import { employmentIncome, type Job } from '@relio/tax-engine'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { incomeEvents, incomeSources, sourceYears } from '../../db/schema'
import { found, refuse, yearOf } from './common'
import { getTaxpayer } from './people'

type Source = typeof incomeSources.$inferSelect
type SourceEvent = typeof incomeEvents.$inferSelect
type SourceYear = typeof sourceYears.$inferSelect

export interface NewSource {
  personId: string
  kind: Source['kind']
  name: string
  startDate: string
  endDate?: string | null
  /** Jobs: pay per month from the start date. */
  monthlySen?: number | null
  isRegular?: boolean | null
  oneOffReason?: string | null
  /** Side and other income: net amount for `year`. */
  year?: number
  totalSen?: number | null
}

function checkDates(startDate: string, endDate: string | null): void {
  if (endDate !== null && endDate < startDate) throw refuse('The end date is before the start date.')
}

export async function addSource(db: Db, input: NewSource): Promise<Source> {
  await getTaxpayer(db, input.personId)
  const endDate = input.endDate ?? null
  checkDates(input.startDate, endDate)
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(incomeSources).values({
      personId: input.personId, kind: input.kind, name: input.name, startDate: input.startDate, endDate,
      isRegular: input.kind === 'side' ? input.isRegular ?? null : null,
      oneOffReason: input.kind === 'side' ? input.oneOffReason ?? null : null,
    }).returning()
    const source = found(row, 'income')
    if (input.kind === 'job') {
      if (input.monthlySen != null) {
        await tx.insert(incomeEvents).values({ sourceId: source.id, kind: 'rate', date: input.startDate, amountSen: input.monthlySen })
      }
    }
    else if (input.totalSen != null) {
      await tx.insert(sourceYears).values({ sourceId: source.id, year: input.year ?? yearOf(input.startDate), totalSen: input.totalSen })
    }
    return source
  })
}

export type SourcePatch = Partial<Pick<Source, 'name' | 'startDate' | 'endDate' | 'isRegular' | 'oneOffReason'>>

export async function updateSource(db: Db, id: string, patch: SourcePatch): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(incomeSources).where(eq(incomeSources.id, id)).for('update')
    const next = { ...found(row, 'income'), ...patch }
    checkDates(next.startDate, next.endDate)
    await tx.update(incomeSources).set(patch).where(eq(incomeSources.id, id))
  })
}

export async function removeSource(db: Db, id: string): Promise<void> {
  await db.delete(incomeSources).where(eq(incomeSources.id, id))
}

export interface NewEvent { kind: SourceEvent['kind'], date: string, amountSen: number }

export async function addEvent(db: Db, sourceId: string, event: NewEvent): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(incomeSources).where(eq(incomeSources.id, sourceId)).for('update')
    const source = found(row, 'job')
    if (source.kind !== 'job') throw refuse('Only a job has pay changes and bonuses.')
    if (event.date < source.startDate) throw refuse('That date is before this job started.')
    if (event.kind === 'rate') {
      if (source.endDate !== null && event.date > source.endDate) throw refuse('That date is after this job ended.')
      await tx.delete(incomeEvents).where(and(
        eq(incomeEvents.sourceId, sourceId), eq(incomeEvents.kind, 'rate'), eq(incomeEvents.date, event.date)))
    }
    await tx.insert(incomeEvents).values({ sourceId, ...event })
  })
}

export async function removeEvent(db: Db, id: string): Promise<void> {
  await db.delete(incomeEvents).where(eq(incomeEvents.id, id))
}

export type YearFigures = Partial<Pick<SourceYear, 'totalSen' | 'pcbSen' | 'epfSen' | 'socsoSen'>>

export async function setSourceYear(db: Db, sourceId: string, year: number, figures: YearFigures): Promise<void> {
  const [source] = await db.select().from(incomeSources).where(eq(incomeSources.id, sourceId))
  found(source, 'income')
  await db.insert(sourceYears).values({ sourceId, year, ...figures })
    .onConflictDoUpdate({ target: [sourceYears.sourceId, sourceYears.year], set: figures })
}

export interface SourceInYear {
  id: string
  kind: Source['kind']
  name: string
  startDate: string
  endDate: string | null
  isRegular: boolean | null
  oneOffReason: string | null
  sen: number
  /** `ea`: from the EA form. `entered`: a net figure you typed. `estimate`: worked out from pay. */
  basis: 'ea' | 'entered' | 'estimate' | 'unknown'
  monthlySen: number | null
  events: { id: string, kind: SourceEvent['kind'], date: string, amountSen: number }[]
  figures: { totalSen: number | null, pcbSen: number | null, epfSen: number | null, socsoSen: number | null }
}

export async function sourcesOf(db: Db, personId: string) {
  const sources = await db.select().from(incomeSources).where(eq(incomeSources.personId, personId))
    .orderBy(asc(incomeSources.startDate), asc(incomeSources.createdAt), asc(incomeSources.id))
  const ids = sources.map(s => s.id)
  const events = ids.length
    ? await db.select().from(incomeEvents).where(inArray(incomeEvents.sourceId, ids)).orderBy(asc(incomeEvents.date), asc(incomeEvents.id))
    : []
  const totals = ids.length ? await db.select().from(sourceYears).where(inArray(sourceYears.sourceId, ids)) : []
  return { sources, events, totals }
}

export async function sourcesIn(db: Db, personId: string, year: number): Promise<SourceInYear[]> {
  const { sources, events, totals } = await sourcesOf(db, personId)
  return sources.flatMap((source): SourceInYear[] => {
    const own = events.filter(e => e.sourceId === source.id)
    const row = totals.find(t => t.sourceId === source.id && t.year === year)
    const rates = own.filter(e => e.kind === 'rate')
    const oneOff = source.kind === 'side' && source.isRegular === false
    const running = oneOff
      ? yearOf(source.startDate) === year
      : yearOf(source.startDate) <= year && (source.endDate === null || yearOf(source.endDate) >= year)
    let sen = row?.totalSen ?? 0
    let basis: SourceInYear['basis'] = row?.totalSen != null ? 'entered' : 'unknown'
    let active = running || row?.totalSen != null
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
      isRegular: source.isRegular, oneOffReason: source.oneOffReason, sen, basis,
      monthlySen: rates.filter(r => yearOf(r.date) <= year).at(-1)?.amountSen ?? rates[0]?.amountSen ?? null,
      events: own.filter(e => yearOf(e.date) === year).map(({ id, kind, date, amountSen }) => ({ id, kind, date, amountSen })),
      figures: {
        totalSen: row?.totalSen ?? null, pcbSen: row?.pcbSen ?? null,
        epfSen: row?.epfSen ?? null, socsoSen: row?.socsoSen ?? null,
      },
    }]
  })
}
