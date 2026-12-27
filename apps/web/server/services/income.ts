import { employmentIncome, type Job } from '@relio/tax-engine'
import { rulesFor } from '@relio/tax-rules'
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, ne } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { incomeEvents, incomeSources, sourceYears } from '../../db/schema'
import type { IncomeEntry } from '../../shared/chat'
import { found, refuse, todayInMalaysia, yearOf, type Tx } from './common'
import { getTaxpayer } from './people'

type Source = typeof incomeSources.$inferSelect
type SourceEvent = typeof incomeEvents.$inferSelect
type SourceYear = typeof sourceYears.$inferSelect

export type YearFigures = Partial<Pick<SourceYear, 'totalSen' | 'pcbSen' | 'epfSen' | 'socsoSen'>>

export interface NewSource {
  personId: string
  kind: Source['kind']
  name: string
  /** Left out, it is the first pay line or entry, or 1 January of `year`. */
  startDate?: string | null
  endDate?: string | null
  /** Jobs: pay per month from the start date. */
  monthlySen?: number | null
  /** Jobs: pay per month from each date, so a promotion is a second line. */
  pay?: { from: string, monthlySen: number }[]
  bonuses?: { date: string, amountSen: number }[]
  /** Jobs: figures from the EA form. */
  figures?: { year: number } & YearFigures
  isRegular?: boolean | null
  /** Ongoing side work: whether the person said it is a business. Left out, it is asked. */
  isBusiness?: boolean | null
  oneOffReason?: string | null
  /** Side and other income: separate payments and costs. */
  entries?: IncomeEntry[]
  /** Side and other income: net amount for a year. */
  total?: { year: number, totalSen: number } | null
  year?: number
  totalSen?: number | null
}

function checkDates(startDate: string, endDate: string | null): void {
  if (endDate !== null && endDate < startDate) throw refuse('The end date is before the start date.')
}

export interface NewEvent {
  kind: SourceEvent['kind'], date: string, amountSen: number, label?: string | null
  /** The notice of money received a payment was accepted from. */
  documentId?: string | null
}

const isEntry = (kind: SourceEvent['kind']): boolean => kind === 'paid' || kind === 'cost'
const labelOf = (event: { label?: string | null }): string | null => event.label?.trim() || null

function checkEvent(source: Pick<Source, 'kind' | 'startDate' | 'endDate'>, { kind, date }: Pick<NewEvent, 'kind' | 'date'>): void {
  if (source.kind === 'job' && isEntry(kind)) throw refuse('A job has pay changes and bonuses, not separate payments and costs.')
  if (source.kind !== 'job' && !isEntry(kind)) throw refuse('Only a job has pay changes and bonuses.')
  if (isEntry(kind)) {
    // It would show in no year, so a mistyped date could never be found and corrected.
    if (!rulesFor(yearOf(date))) throw refuse(`There are no tax rules for ${yearOf(date)}, so nothing can be dated then.`)
    return
  }
  if (date < source.startDate) throw refuse('That date is before this job started.')
  if (kind === 'rate' && source.endDate !== null && date > source.endDate) throw refuse('That date is after this job ended.')
}

const earliest = (dates: string[]): string | undefined => [...dates].sort()[0]

export async function addSource(db: Db, input: NewSource): Promise<Source> {
  await getTaxpayer(db, input.personId)
  const { kind, name, pay = [], bonuses = [], entries = [], figures } = input
  const job = kind === 'job'
  if (job && (input.total || input.totalSen != null)) throw refuse('A job has monthly pay and bonuses, not one total.')
  if (!job && figures) throw refuse('Only a job has an EA form.')
  const totalYear = input.total?.year ?? input.year
  const first = earliest([...pay.map(p => p.from), ...entries.map(e => e.date)])
  // Work paid before the date given had already started by then.
  const given = !job && input.startDate && first && first < input.startDate ? first : input.startDate
  const startDate = given || first || (!job && totalYear ? `${totalYear}-01-01` : null)
  if (!startDate) throw refuse('Say when this income started.')
  const endDate = input.endDate ?? null
  checkDates(startDate, endDate)
  const rates = [...pay]
  if (job && input.monthlySen != null) rates.push({ from: startDate, monthlySen: input.monthlySen })
  if (new Set(rates.map(r => r.from)).size < rates.length) throw refuse('Two pay amounts start on the same date.')
  const events: NewEvent[] = [
    ...rates.map(r => ({ kind: 'rate' as const, date: r.from, amountSen: r.monthlySen })),
    ...bonuses.map(b => ({ kind: 'bonus' as const, ...b })),
    ...entries,
  ]
  for (const event of events) checkEvent({ kind, startDate, endDate }, event)
  const totals = figures ?? (input.total || (!job && input.totalSen != null ? { year: totalYear ?? yearOf(startDate), totalSen: input.totalSen } : null))

  return db.transaction(async (tx) => {
    const [row] = await tx.insert(incomeSources).values({
      personId: input.personId, kind, name, startDate, endDate,
      isRegular: kind === 'side' ? input.isRegular ?? null : null,
      isBusiness: kind === 'side' && input.isRegular === true ? input.isBusiness ?? null : null,
      oneOffReason: kind === 'side' ? input.oneOffReason ?? null : null,
    }).returning()
    const source = found(row, 'income')
    if (events.length) {
      await tx.insert(incomeEvents).values(events.map(e => ({ sourceId: source.id, kind: e.kind, date: e.date, amountSen: e.amountSen, label: labelOf(e) })))
    }
    if (totals) await tx.insert(sourceYears).values({ sourceId: source.id, ...totals })
    return source
  })
}

export type SourcePatch = Partial<Pick<Source, 'name' | 'startDate' | 'endDate' | 'isRegular' | 'isBusiness' | 'oneOffReason' | 'hasDates'>>

/** One-off work whose dates the person typed. They are kept as typed: payments outside them show as outside, and move nothing. */
const keepsDates = (source: Pick<Source, 'kind' | 'isRegular' | 'hasDates'>): boolean => source.kind === 'side' && source.isRegular === false && source.hasDates

export async function updateSource(db: Db, id: string, patch: SourcePatch): Promise<void> {
  await db.transaction(async (tx) => {
    const next = { ...await lockSource(tx, id), ...patch }
    checkDates(next.startDate, next.endDate)
    if (patch.startDate !== undefined && next.kind !== 'job' && !keepsDates(next)) {
      const first = earliest(await entryDates(tx, id))
      if (first && first < next.startDate) throw refuse(`The first payment or cost is dated ${first}. The start cannot be after it.`)
    }
    // Only ongoing side work is or is not a business, so the answer does not outlive a change to anything else.
    const isBusiness = next.kind === 'side' && next.isRegular === true ? next.isBusiness : null
    await tx.update(incomeSources).set({ ...patch, ...(patch.isRegular !== undefined || patch.isBusiness !== undefined ? { isBusiness } : {}) }).where(eq(incomeSources.id, id))
  })
}

/**
 * Side work that is paid through a payroll is a job. The entry becomes one: each payment stays, as pay received on its date,
 * and a total typed for a year stays as that year's pay. Costs stay recorded and stop counting, because a job has none.
 */
export async function sideToJob(db: Db, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const source = await lockSource(tx, id)
    if (source.kind !== 'side') throw refuse('Only side work can be turned into a job.')
    const paid = await tx.select().from(incomeEvents).where(and(eq(incomeEvents.sourceId, id), eq(incomeEvents.kind, 'paid')))
    // Money from a job that came by bank transfer is proof only, so payments accepted from transfers cannot become pay.
    if (paid.some(e => e.documentId !== null)) throw refuse('Some of its payments were accepted from bank transfers, and a job does not count transfers. Take those transfers back under Money received first, or add the job as a new income.')
    await tx.update(incomeEvents).set({ kind: 'bonus' }).where(and(eq(incomeEvents.sourceId, id), eq(incomeEvents.kind, 'paid')))
    const first = earliest(paid.map(e => e.date))
    await tx.update(incomeSources).set({ kind: 'job', ...(first && first < source.startDate ? { startDate: first } : {}) }).where(eq(incomeSources.id, id))
  })
}

/** Undo of `sideToJob`, for a job nothing was added to since: it is side work again, with the answers, payments and costs it had. */
export async function jobToSide(db: Db, id: string, startDate: string): Promise<void> {
  await db.transaction(async (tx) => {
    const source = await lockSource(tx, id)
    if (source.kind !== 'job') throw refuse('This is not a job.')
    const [rate] = await tx.select().from(incomeEvents).where(and(eq(incomeEvents.sourceId, id), eq(incomeEvents.kind, 'rate'))).limit(1)
    if (rate) throw refuse('It has monthly pay now, so it stays a job.')
    await tx.update(incomeEvents).set({ kind: 'paid' }).where(and(eq(incomeEvents.sourceId, id), eq(incomeEvents.kind, 'bonus')))
    await tx.update(incomeSources).set({ kind: 'side', startDate }).where(eq(incomeSources.id, id))
  })
}

/** An income that is recorded and counts. One that was removed is left out of everything until it is put back. */
const live = isNull(incomeSources.removedAt)

/** How long a removed income can still be put back. */
const KEEP_REMOVED_MS = 30 * 86_400_000

/**
 * Takes an income out of every year without deleting anything: its pay, entries, yearly figures and the documents attached to it
 * stay as they are, so putting it back gives exactly what was there. Removing it twice does not start the 30 days again.
 */
export async function removeSource(db: Db, id: string, now = new Date()): Promise<void> {
  await db.update(incomeSources).set({ removedAt: now }).where(and(eq(incomeSources.id, id), live))
}

/** Undo: the same income again. One that is not removed is left alone, so a second press changes nothing. */
export async function restoreSource(db: Db, id: string): Promise<void> {
  const [row] = await db.update(incomeSources).set({ removedAt: null }).where(eq(incomeSources.id, id)).returning({ id: incomeSources.id })
  found(row, 'income')
}

export interface RemovedSource { id: string, kind: Source['kind'], name: string, removedOn: string, goesOn: string }

/** What a person removed and can still put back, newest first, with the day each is deleted for good. */
export async function removedSources(db: Db, personId: string): Promise<RemovedSource[]> {
  const rows = await db.select().from(incomeSources).where(and(eq(incomeSources.personId, personId), isNotNull(incomeSources.removedAt)))
    .orderBy(desc(incomeSources.removedAt), asc(incomeSources.id))
  return rows.flatMap(({ id, kind, name, removedAt }) => removedAt
    ? [{ id, kind, name, removedOn: todayInMalaysia(removedAt), goesOn: todayInMalaysia(new Date(removedAt.getTime() + KEEP_REMOVED_MS)) }]
    : [])
}

/** Deletes for good, with everything it had, what was removed long enough ago that Undo is out of reach. */
export async function purgeRemovedSources(db: Db, now: Date): Promise<number> {
  const rows = await db.delete(incomeSources).where(lt(incomeSources.removedAt, new Date(now.getTime() - KEEP_REMOVED_MS))).returning({ id: incomeSources.id })
  return rows.length
}

/** Holds an income until the end of the transaction, so that what is checked about it is still true when it is written. */
export async function lockSource(tx: Tx, id: string): Promise<Source> {
  const [row] = await tx.select().from(incomeSources).where(and(eq(incomeSources.id, id), live)).for('update')
  return found(row, 'income')
}

const entryDates = async (tx: Tx, sourceId: string): Promise<string[]> =>
  (await tx.select({ date: incomeEvents.date }).from(incomeEvents)
    .where(and(eq(incomeEvents.sourceId, sourceId), inArray(incomeEvents.kind, ['paid', 'cost'])))).map(e => e.date)

/**
 * Keeps the start of side work on or before its first entry. `was` is an entry's old date: a start that came
 * from it moves along, so a mistyped year does not leave empty years behind.
 */
async function followEntries(tx: Tx, source: Source, was?: string): Promise<void> {
  if (source.kind === 'job' || keepsDates(source)) return
  const first = earliest(await entryDates(tx, source.id))
  if (!first || (first >= source.startDate && was !== source.startDate)) return
  const startDate = source.endDate !== null && first > source.endDate ? source.endDate : first
  if (startDate !== source.startDate) await tx.update(incomeSources).set({ startDate }).where(eq(incomeSources.id, source.id))
}

export async function addEvent(db: Tx, sourceId: string, event: NewEvent): Promise<void> {
  await db.transaction(async (tx) => {
    const source = await lockSource(tx, sourceId)
    checkEvent(source, event)
    if (event.kind === 'rate') {
      await tx.delete(incomeEvents).where(and(
        eq(incomeEvents.sourceId, sourceId), eq(incomeEvents.kind, 'rate'), eq(incomeEvents.date, event.date)))
    }
    await tx.insert(incomeEvents).values({ sourceId, kind: event.kind, date: event.date, amountSen: event.amountSen, label: labelOf(event), documentId: event.documentId ?? null })
    await followEntries(tx, source)
  })
}

/** The event with its income locked, so two changes to one income wait for each other. */
async function lockEvent(tx: Tx, id: string): Promise<{ source: Source, event: SourceEvent } | null> {
  const [seen] = await tx.select({ sourceId: incomeEvents.sourceId }).from(incomeEvents).where(eq(incomeEvents.id, id))
  if (!seen) return null
  const source = await lockSource(tx, seen.sourceId)
  const [event] = await tx.select().from(incomeEvents).where(eq(incomeEvents.id, id))
  return event ? { source, event } : null
}

export async function updateEvent(db: Db, id: string, change: Omit<NewEvent, 'kind'>): Promise<void> {
  await db.transaction(async (tx) => {
    const { source, event } = found(await lockEvent(tx, id) ?? undefined, 'entry')
    // The first pay can be older than a start date that was corrected later.
    if (change.date !== event.date) {
      checkEvent(source, { kind: event.kind, date: change.date })
      if (event.kind === 'rate') {
        const [same] = await tx.select({ id: incomeEvents.id }).from(incomeEvents).where(and(
          eq(incomeEvents.sourceId, source.id), eq(incomeEvents.kind, 'rate'), eq(incomeEvents.date, change.date), ne(incomeEvents.id, id)))
        if (same) throw refuse('Another pay amount starts on the same date.')
      }
    }
    await tx.update(incomeEvents).set({ date: change.date, amountSen: change.amountSen, label: labelOf(change) }).where(eq(incomeEvents.id, id))
    await followEntries(tx, source, event.date)
  })
}

export async function removeEvent(db: Tx, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const locked = await lockEvent(tx, id)
    if (!locked) return
    await tx.delete(incomeEvents).where(eq(incomeEvents.id, id))
    await followEntries(tx, locked.source, locked.event.date)
  })
}

/**
 * Writes a job's or other income's figures for a year. The income is held and the figures are written in one transaction, so it
 * waits for anything that holds the income while it checks these figures and then writes them, such as accepting the payslip
 * totals, and nothing of the kind can run between its own lock and its write. Called inside a transaction, it joins that one.
 */
export async function setSourceYear(db: Tx, sourceId: string, year: number, figures: YearFigures): Promise<void> {
  await db.transaction(async (tx) => {
    await lockSource(tx, sourceId)
    await tx.insert(sourceYears).values({ sourceId, year, ...figures })
      .onConflictDoUpdate({ target: [sourceYears.sourceId, sourceYears.year], set: figures })
  })
}

export interface SourceInYear {
  id: string
  kind: Source['kind']
  name: string
  startDate: string
  endDate: string | null
  isRegular: boolean | null
  /** Ongoing side work: whether the person calls it a business. Null until they say. */
  isBusiness: boolean | null
  oneOffReason: string | null
  /** One-off work: the person gave its dates, so it is listed in every year they touch. */
  hasDates: boolean
  /** Listed only because it has an amount this year: the year is not within its dates. */
  outside: boolean
  /** Side and other income: what each year with an amount counts, oldest first, whatever the year in view. */
  years: { year: number, sen: number }[]
  /** Side and other income: how many payments it has in all years. */
  paidCount: number
  sen: number
  /** `ea`: from the EA form. `entered`: a net figure you typed. `entries`: payments less costs. `estimate`: worked out from pay. */
  basis: 'ea' | 'entered' | 'entries' | 'estimate' | 'unknown'
  /** Payments less costs, below zero for a loss. Null without any this year. A typed total still wins. */
  entriesSen: number | null
  monthlySen: number | null
  /** Every pay line of a job, whatever the year. */
  pay: { id: string, from: string, monthlySen: number }[]
  /** `documentId` is the notice of money received a payment was accepted from, null for one typed by hand. */
  events: { id: string, kind: SourceEvent['kind'], date: string, amountSen: number, label: string | null, documentId: string | null }[]
  figures: { totalSen: number | null, pcbSen: number | null, epfSen: number | null, socsoSen: number | null }
}

/**
 * The one order income is listed in, on the Income page and in the export: by start, then by when it was added, then by name.
 * Two added in the same instant have the same time, and an ID is random, so the name decides before the ID does:
 * the order never changes from one look to the next. Two entries that still tie read the same on screen.
 */
export const sourceOrder = [asc(incomeSources.startDate), asc(incomeSources.createdAt), asc(incomeSources.name), asc(incomeSources.kind), asc(incomeSources.id)] as const

export async function sourcesOf(db: Tx, personId: string) {
  const sources = await db.select().from(incomeSources).where(and(eq(incomeSources.personId, personId), live))
    .orderBy(...sourceOrder)
  const ids = sources.map(s => s.id)
  const events = ids.length
    ? await db.select().from(incomeEvents).where(inArray(incomeEvents.sourceId, ids)).orderBy(asc(incomeEvents.date), asc(incomeEvents.kind), asc(incomeEvents.label), asc(incomeEvents.amountSen), asc(incomeEvents.id))
    : []
  const totals = ids.length ? await db.select().from(sourceYears).where(inArray(sourceYears.sourceId, ids)) : []
  return { sources, events, totals }
}

/** What side or other income counts in each year it has an amount: the total typed for that year, or else its payments less costs. */
function yearsCounted(entries: SourceEvent[], totals: SourceYear[]): SourceInYear['years'] {
  const net = new Map<number, number>()
  for (const e of entries) net.set(yearOf(e.date), (net.get(yearOf(e.date)) ?? 0) + (e.kind === 'cost' ? -e.amountSen : e.amountSen))
  const typed = new Map(totals.flatMap(t => t.totalSen === null ? [] : [[t.year, t.totalSen] as const]))
  return [...new Set([...net.keys(), ...typed.keys()])].sort((a, b) => a - b)
    .map(year => ({ year, sen: typed.get(year) ?? Math.max(0, net.get(year) ?? 0) }))
}

export async function sourcesIn(db: Tx, personId: string, year: number): Promise<SourceInYear[]> {
  const { sources, events, totals } = await sourcesOf(db, personId)
  return sources.flatMap((source): SourceInYear[] => {
    const own = events.filter(e => e.sourceId === source.id)
    const row = totals.find(t => t.sourceId === source.id && t.year === year)
    const rates = own.filter(e => e.kind === 'rate')
    const entries = own.filter(e => isEntry(e.kind))
    const inYear = entries.filter(e => yearOf(e.date) === year)
    const entriesSen = inYear.length ? inYear.reduce((n, e) => n + (e.kind === 'cost' ? -e.amountSen : e.amountSen), 0) : null
    const oneOff = source.kind === 'side' && source.isRegular === false
    const within = yearOf(source.startDate) <= year && (source.endDate === null || yearOf(source.endDate) >= year)
    /** One-off work with no dates given belongs to the years its money is in, however long ago it started. */
    const byMoney = oneOff && !source.hasDates
    const running = byMoney
      // Once its money is recorded, it belongs only to the years it was paid in.
      ? yearOf(source.startDate) === year && !entries.length && !totals.some(t => t.sourceId === source.id && t.totalSen !== null)
      : within
    let sen = row?.totalSen ?? Math.max(0, entriesSen ?? 0)
    let basis: SourceInYear['basis'] = row?.totalSen != null ? 'entered' : entriesSen !== null ? 'entries' : 'unknown'
    let active = running || basis !== 'unknown'
    if (source.kind === 'job') {
      const job: Job = {
        id: source.id, startDate: source.startDate, endDate: source.endDate,
        rates: rates.map(r => ({ from: r.date, monthlySen: r.amountSen })),
        bonuses: own.filter(e => e.kind === 'bonus').map(b => ({ date: b.date, amountSen: b.amountSen })),
        eaGrossSen: row?.totalSen != null ? { [year]: row.totalSen } : {},
      }
      ;({ sen, basis, active } = employmentIncome(job, year))
    }
    if (!active) return []
    return [{
      id: source.id, kind: source.kind, name: source.name, startDate: source.startDate, endDate: source.endDate,
      isRegular: source.isRegular, isBusiness: source.isBusiness, oneOffReason: source.oneOffReason, hasDates: source.hasDates,
      outside: source.kind !== 'job' && !byMoney && !within,
      years: source.kind === 'job' ? [] : yearsCounted(entries, totals.filter(t => t.sourceId === source.id)),
      paidCount: entries.filter(e => e.kind === 'paid').length,
      sen, basis, entriesSen,
      monthlySen: rates.filter(r => yearOf(r.date) <= year).at(-1)?.amountSen ?? rates[0]?.amountSen ?? null,
      pay: rates.map(r => ({ id: r.id, from: r.date, monthlySen: r.amountSen })),
      // A job that was side work before keeps that work's costs, which a job neither shows nor counts.
      events: own.filter(e => yearOf(e.date) === year && !(source.kind === 'job' && isEntry(e.kind))).map(({ id, kind, date, amountSen, label, documentId }) => ({ id, kind, date, amountSen, label, documentId })),
      figures: {
        totalSen: row?.totalSen ?? null, pcbSen: row?.pcbSen ?? null,
        epfSen: row?.epfSen ?? null, socsoSen: row?.socsoSen ?? null,
      },
    }]
  })
}

/** Tax employers took from pay. Null while any job's figure is missing. */
export function deductedFrom(sources: SourceInYear[]): number | null {
  const jobs = sources.filter(s => s.kind === 'job')
  return jobs.every(s => s.figures.pcbSen !== null) ? jobs.reduce((n, s) => n + (s.figures.pcbSen ?? 0), 0) : null
}
