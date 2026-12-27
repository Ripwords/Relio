import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documentDistinct, documentLinks, documentPay, documentRefusals, documents, incomeEvents, incomeSources } from '../../db/schema'
import { paidApart, paidOutDiffers, pairOf } from '../../shared/duplicates'
import { gapWrites, payChanges, payGap, payWrites, type PayGap, type PayLine, type PayWrites } from '../../shared/pay-levels'
import { PAY_FIGURES, disagreeLine, totalsOffer, type PayFigure, type PayFigures } from '../../shared/payslip-totals'
import { canonical, found, refuse, type Tx } from './common'
import { lockSource, setSourceYear, sourceOrder, sourcesIn, type SourceInYear } from './income'
import { unreadReasons } from './read-outcome'

/** Every amount added up. Null when there is none, or when any of them is not known. */
const sum = (amounts: (number | null)[]): number | null => amounts.length ? amounts.reduce<number | null>((n, a) => n === null || a === null ? null : n + a, 0) : null

export interface PayslipMonth {
  /**
   * `found`: one payslip with figures is kept, or several that are added together. `disagree`: the payslips kept look like two readings
   * of one and differ, so none of them is counted until the person settles it. `missing`: one is expected and none is.
   * `outside`: none is expected, before the job, after it, or not yet.
   */
  state: 'found' | 'disagree' | 'missing' | 'outside'
  /** The payslips counted, or the ones that disagree, newest reading first: those filed under this year, which Records can open from here. */
  documentIds: string[]
  /** How many payslips are added together for the month, or how many disagree. */
  slips: number
  /** The pay before anything was taken off, over the payslips counted. Null without one, or when one of them shows none. */
  grossSen: number | null
  /** The basic salary over the payslips counted that print one, such as the pay slip of a month that also has a bonus slip. Null when none does. */
  basicSen: number | null
  /** The pairs of payslips that may be one read twice, which is why the month disagrees. Saying these are different settles it. Empty otherwise. */
  unclear: DocumentPair[]
  /** The pairs counted as separate payslips only because the person said so, here or in Records. Forgetting one puts that pair in doubt again. */
  apart: DocumentPair[]
}

/** Two documents, written one way round whichever is named first. */
export type DocumentPair = ReturnType<typeof pairOf>

/** The payslips kept for one job in one year. Nothing here is counted as income or as tax paid until the person accepts the totals. */
export interface JobPayslips {
  sourceId: string
  /** Twelve, January first. */
  months: PayslipMonth[]
  /** The months with a payslip that is counted. */
  found: number
  /** The months a payslip is due for, and any other month that has one. */
  expected: number
  /** The year is over, or the job has ended: no more payslips are coming, so the totals can stand for the year. */
  over: boolean
  /** Every month of the job in this year has a payslip that is counted, none is in doubt, and no more are coming. Only then can the totals be used. */
  complete: boolean
  /** Added up over every payslip counted. Null unless each of them shows the figure: a month that lacks it is not added as nothing. */
  pcbSen: number | null
  epfSen: number | null
  socsoSen: number | null
  /** For each figure, the months, 1 for January, with a counted payslip that does not show it. A printed zero is shown; a figure that was not read is not. */
  lacking: Record<PayFigure, number[]>
}

type Slip = Pick<typeof documentPay.$inferSelect, 'period' | 'readAt' | 'grossSen' | 'basicSen' | 'employerTaxNo' | 'employerEpfNo' | PayFigure> & { id: string, filedUnder: number, receivedAt: Date, totalSen: number | null }

/**
 * How two payslips for one job and month stand to each other. `apart`: two payslips, both part of the month's pay, because the
 * person said so or their amounts differ. `copy`: the same figures throughout, so one payslip kept twice. `unclear`: the same pay
 * with different figures, such as one reading that lacks what the other has, or only a different amount paid out, which may be
 * one payslip read twice.
 */
function tie(a: Slip, b: Slip, saidDifferent: boolean): 'apart' | 'copy' | 'unclear' {
  if (saidDifferent || paidApart(a, b)) return 'apart'
  return a.grossSen === b.grossSen && PAY_FIGURES.every(key => a[key] === b[key]) && !paidOutDiffers(a, b) ? 'copy' : 'unclear'
}

/**
 * Which of a month's payslips are counted, newest reading first. A copy is counted once. When any two are unclear, none can be.
 * `unclear` names those pairs, and `apart` the pairs that would be in doubt, or one counted once, had the person not said they are different.
 */
function settle(own: readonly Slip[], saidDifferent: (a: Slip, b: Slip) => boolean): { counted: Slip[], unclear: DocumentPair[], apart: DocumentPair[] } {
  const counted: Slip[] = []
  const unclear: DocumentPair[] = []
  const apart: DocumentPair[] = []
  for (const slip of own) {
    const ties = counted.map((kept) => {
      const said = saidDifferent(slip, kept)
      const found = tie(slip, kept, said)
      if (found === 'unclear') unclear.push(pairOf(slip.id, kept.id))
      else if (said && tie(slip, kept, false) !== 'apart') apart.push(pairOf(slip.id, kept.id))
      return found
    })
    if (!ties.includes('copy')) counted.push(slip)
  }
  return { counted, unclear, apart }
}

/**
 * Which months of a year each job has a payslip for, from the figures an AI reading kept.
 * A payslip counts for the job it is attached to. One attached to nothing counts for the job the person had that month, when there was only one.
 * Failing that, it counts for the job whose other payslips carry the same employer's number, which tells two jobs held at once apart,
 * or for the one job of that month not yet known by a number when every other is known by a different one.
 * Two payslips for one month are added together when they are two payslips, and counted once when one is a copy of the other.
 */
export async function payslipMonths(db: Tx, personId: string, year: number, today: string): Promise<JobPayslips[]> {
  const periods = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
  const everyJob = await db.select().from(incomeSources).where(and(eq(incomeSources.personId, personId), eq(incomeSources.kind, 'job'), isNull(incomeSources.removedAt)))
    .orderBy(...sourceOrder)
  const jobs = everyJob.filter(j => j.startDate.slice(0, 4) <= String(year) && (j.endDate === null || j.endDate.slice(0, 4) >= String(year)))
  if (!jobs.length) return []
  const heldIn = (job: typeof jobs[number], period: string): boolean => job.startDate.slice(0, 7) <= period && (job.endDate === null || job.endDate.slice(0, 7) >= period)

  // Every year's payslips: one from another year can show which job an employer's number belongs to.
  const everySlip: Slip[] = await db.select({
    id: documents.id, filedUnder: documents.year, receivedAt: documents.receivedAt, totalSen: documents.totalSen, period: documentPay.period, readAt: documentPay.readAt,
    grossSen: documentPay.grossSen, pcbSen: documentPay.pcbSen, epfSen: documentPay.epfSen, socsoSen: documentPay.socsoSen,
    basicSen: documentPay.basicSen, employerTaxNo: documentPay.employerTaxNo, employerEpfNo: documentPay.employerEpfNo,
  }).from(documentPay).innerJoin(documents, eq(documents.id, documentPay.documentId))
    .where(and(eq(documents.personId, personId), isNull(documents.binnedAt), eq(documentPay.form, 'payslip'), isNotNull(documentPay.period)))
  const slips = everySlip.filter(s => s.period?.startsWith(`${year}-`))
  const ids = slips.map(s => s.id)
  const links = everySlip.length
    // A payslip attached to a job that was removed stays attached to it, so it counts for no other job until that one is put back or deleted for good.
    ? await db.select({ documentId: documentLinks.documentId, sourceId: documentLinks.sourceId }).from(documentLinks)
        .where(and(inArray(documentLinks.documentId, everySlip.map(s => s.id)), isNotNull(documentLinks.sourceId)))
    : []
  // A payslip the person took off a job is not that job's, whatever the month or its numbers say.
  const refused = new Set((everySlip.length
    ? await db.select({ documentId: documentRefusals.documentId, sourceId: documentRefusals.sourceId }).from(documentRefusals)
        .where(and(inArray(documentRefusals.documentId, everySlip.map(s => s.id)), isNotNull(documentRefusals.sourceId)))
    : []).map(r => `${r.documentId} ${r.sourceId}`))
  const notRefused = (slip: Slip, jobId: string): boolean => !refused.has(`${slip.id} ${jobId}`)
  // What the person said in Records about two documents that looked like one holds here too.
  const different = new Set((ids.length ? await db.select().from(documentDistinct).where(inArray(documentDistinct.a, ids)) : []).map(({ a, b }) => `${a} ${b}`))
  const saidDifferent = (one: Slip, other: Slip): boolean => different.has(Object.values(pairOf(one.id, other.id)).join(' '))
  // The one read last comes first, so it is the one a month opens.
  const newestFirst = [...slips].sort((a, b) => b.readAt.getTime() - a.readAt.getTime() || b.receivedAt.getTime() - a.receivedAt.getTime() || (a.id < b.id ? 1 : -1))
  /** The jobs a payslip is for without looking at its numbers: the ones it is attached to, or the only job held that month. */
  const byRule = (slip: Slip): { attached: boolean, jobIds: string[] } => {
    const attached = links.filter(l => l.documentId === slip.id).map(l => l.sourceId)
    if (attached.length) return { attached: true, jobIds: everyJob.filter(j => attached.includes(j.id)).map(j => j.id) }
    const held = everyJob.filter(j => slip.period !== null && heldIn(j, slip.period))
    return { attached: false, jobIds: held.length === 1 ? held.map(j => j.id).filter(id => notRefused(slip, id)) : [] }
  }
  const numbersOf = (slip: Slip): string[] => [...(slip.employerTaxNo ? [`tax ${slip.employerTaxNo}`] : []), ...(slip.employerEpfNo ? [`epf ${slip.employerEpfNo}`] : [])]
  /**
   * Which job each employer's number belongs to, learnt from the payslips that already have exactly one job. A number seen on two
   * jobs' payslips teaches nothing, and neither does any number of a job whose payslips carry two numbers of one kind: either the
   * records hold one employer as two jobs or two as one, and that is the person's to sort out, so nothing is matched or merged.
   */
  const { numberJob, mixed } = (() => {
    const seen = new Map<string, Set<string>>()
    const kinds = new Map<string, Set<string>>()
    for (const slip of everySlip) {
      const [jobId, ...more] = byRule(slip).jobIds
      if (jobId === undefined || more.length) continue
      for (const number of numbersOf(slip)) {
        seen.set(number, (seen.get(number) ?? new Set()).add(jobId))
        const kind = `${jobId} ${number.slice(0, 3)}`
        kinds.set(kind, (kinds.get(kind) ?? new Set()).add(number))
      }
    }
    const mixed = new Set([...kinds].flatMap(([kind, numbers]) => numbers.size > 1 ? [kind.slice(0, -4)] : []))
    return {
      mixed,
      numberJob: new Map([...seen].flatMap(([number, of]): [string, string][] => {
        const [jobId, ...more] = [...of]
        return jobId === undefined || more.length || mixed.has(jobId) ? [] : [[number, jobId]]
      })),
    }
  })()
  /** The job a payslip's numbers name: every number on it must be known and name the same job. */
  const named = (slip: Slip): string | undefined => {
    const numbers = numbersOf(slip)
    const [jobId, ...more] = [...new Set(numbers.map(number => numberJob.get(number)))]
    return numbers.length && !more.length ? jobId : undefined
  }
  /**
   * The payslips whose numbers name no job, but leave only one: every other job held that month is known by a different number
   * of a kind printed on the payslip, and this one is known by none. So the first payslip of a second job needs no attaching.
   * When the payslips left to one job this way carry two numbers of one kind, one of them is some other employer's, and none is placed.
   */
  const leftTo = (() => {
    const known = new Set([...numberJob].map(([number, jobId]) => `${jobId} ${number.slice(0, 3)}`))
    const placed = everySlip.flatMap((slip): { slip: Slip, jobId: string }[] => {
      const { attached, jobIds } = byRule(slip)
      const kinds = [...new Set(numbersOf(slip).map(number => number.slice(0, 3)))]
      if (attached || jobIds.length || !kinds.length || named(slip) !== undefined) return []
      const held = everyJob.filter(j => slip.period !== null && heldIn(j, slip.period))
      const [only, ...more] = held.filter(j => !kinds.some(kind => known.has(`${j.id} ${kind}`)))
      return held.length > 1 && only && !more.length && !mixed.has(only.id) ? [{ slip, jobId: only.id }] : []
    })
    const numbers = new Map<string, Set<string>>()
    for (const { slip, jobId } of placed) {
      for (const number of numbersOf(slip)) {
        const kind = `${jobId} ${number.slice(0, 3)}`
        numbers.set(kind, (numbers.get(kind) ?? new Set()).add(number))
      }
    }
    const unsure = new Set([...numbers].flatMap(([kind, of]) => of.size > 1 ? [kind.slice(0, -4)] : []))
    return new Map(placed.flatMap(({ slip, jobId }): [string, string][] => unsure.has(jobId) ? [] : [[slip.id, jobId]]))
  })()
  const jobsOf = (slip: Slip): string[] => {
    const { attached, jobIds } = byRule(slip)
    // What the person attached stays where they put it, and the only job of a month keeps its payslip.
    if (attached || jobIds.length) return jobs.filter(j => jobIds.includes(j.id)).map(j => j.id)
    const jobId = named(slip) ?? leftTo.get(slip.id)
    return jobId !== undefined && jobs.some(j => j.id === jobId) && notRefused(slip, jobId) ? [jobId] : []
  }
  const owned = newestFirst.map(slip => ({ slip, jobIds: jobsOf(slip) }))
  const here = (of: readonly Slip[]): string[] => of.filter(s => s.filedUnder === year).map(s => s.id)

  return jobs.map((job) => {
    const kept = periods.map((period) => {
      const own = owned.filter(o => o.slip.period === period && o.jobIds.includes(job.id)).map(o => o.slip)
      return { own, ...settle(own, saidDifferent) }
    })
    const months = periods.map((period, i): PayslipMonth => {
      const { own, counted, unclear, apart } = kept[i] ?? { own: [], counted: [], unclear: [], apart: [] }
      if (unclear.length) return { state: 'disagree', documentIds: here(own), slips: own.length, grossSen: null, basicSen: null, unclear, apart }
      if (counted.length) {
        return {
          state: 'found', documentIds: here(counted), slips: counted.length, grossSen: sum(counted.map(s => s.grossSen)),
          basicSen: sum(counted.flatMap(s => s.basicSen === null ? [] : [s.basicSen])), unclear, apart,
        }
      }
      // This month's payslip comes at the end of it, so it is not missing yet.
      return { state: heldIn(job, period) && period < today.slice(0, 7) ? 'missing' : 'outside', documentIds: [], slips: 0, grossSen: null, basicSen: null, unclear, apart }
    })
    // What is in doubt is not added up: the totals are of the payslips that are counted, as the months show them.
    const read = kept.flatMap(({ counted, unclear }, i) => unclear.length ? [] : counted.map(slip => ({ slip, month: i + 1 })))
    const lacking = (key: PayFigure): number[] => [...new Set(read.filter(r => r.slip[key] === null).map(r => r.month))]
    const found = months.filter(m => m.state === 'found').length
    // A year still running is never the year's figure, even with a payslip for every month so far.
    const over = today > `${year}-12-31` || (job.endDate !== null && job.endDate < today)
    return {
      sourceId: job.id, months, found, expected: months.filter(m => m.state !== 'outside').length,
      over, complete: over && found > 0 && !months.some(m => m.state === 'disagree') && periods.every((period, i) => !heldIn(job, period) || months[i]?.state === 'found'),
      pcbSen: sum(read.map(r => r.slip.pcbSen)), epfSen: sum(read.map(r => r.slip.epfSen)), socsoSen: sum(read.map(r => r.slip.socsoSen)),
      lacking: { pcbSen: lacking('pcbSen'), epfSen: lacking('epfSen'), socsoSen: lacking('socsoSen') },
    }
  })
}

/**
 * The income documents of a year with no pay figures that reading can still give: never read, or read without success.
 * One the person left as it is, and one a reading found not to be a payslip, are not counted: no reading changes them.
 */
export async function unreadPayslips(db: Db, personId: string, year: number): Promise<number> {
  const { notPayslip: _, ...waiting } = await unreadReasons(db, personId, year)
  return Object.values(waiting).reduce((n, of) => n + of, 0)
}

export interface AcceptedTotals {
  /** What each figure was before, null for none, so that Undo can put it back with the year's figures. */
  previous: Partial<PayFigures>
}

/**
 * Counts what a job's payslips add up to as its tax, EPF and SOCSO for the year, because the person accepted exactly those figures.
 * The pay total is never written: that is the EA form's, and writing it would say the form has arrived.
 * The check and the write are one step: the job is held until the figures are saved, so nothing typed in between is written over.
 */
export async function acceptPayslipTotals(db: Db, sourceId: string, year: number, today: string, accepted: Partial<Record<PayFigure, number>>): Promise<AcceptedTotals> {
  return db.transaction(async (tx) => {
    const { personId, kind } = await lockSource(tx, sourceId)
    if (kind !== 'job') throw refuse('Only a job has payslips.')
    const slips = (await payslipMonths(tx, personId, year, today)).find(j => j.sourceId === sourceId)
    const inYear = (await sourcesIn(tx, personId, year)).find(s => s.id === sourceId)
    const offer = slips && inYear ? totalsOffer(slips, inYear.figures, inYear.basis === 'ea') : null
    if (!offer || !('write' in offer)) {
      throw refuse(offer?.state === 'matches' ? 'These are already the figures in use.'
        : offer?.state === 'ea' ? 'The figures from your EA form are in use, so the payslips do not replace them.'
          : (slips && disagreeLine(slips.months)) ?? 'The payslip totals can be used once the year is over and every month\u2019s payslip is read.')
    }
    const given = Object.fromEntries(PAY_FIGURES.flatMap(key => accepted[key] === undefined ? [] : [[key, accepted[key]]]))
    if (canonical(given) !== canonical(offer.write)) throw refuse('Your payslips add up differently now. Check the new totals, then use them.', 409)
    await setSourceYear(tx, sourceId, year, offer.write)
    return { previous: offer.previous }
  })
}

type PayEvent = Pick<typeof incomeEvents.$inferSelect, 'id' | 'kind' | 'date' | 'amountSen' | 'label'>

/** A job's pay lines and bonuses before and after the payslips' pay was taken, so that Undo can put back exactly what was there. */
export interface TakenPay { before: PayEvent[], after: PayEvent[] }

const payEvents = (tx: Tx, sourceId: string): Promise<PayEvent[]> =>
  tx.select({ id: incomeEvents.id, kind: incomeEvents.kind, date: incomeEvents.date, amountSen: incomeEvents.amountSen, label: incomeEvents.label }).from(incomeEvents)
    .where(and(eq(incomeEvents.sourceId, sourceId), inArray(incomeEvents.kind, ['rate', 'bonus']))).orderBy(asc(incomeEvents.date), asc(incomeEvents.id))

type Looked = { slips: JobPayslips, inYear: SourceInYear }

/**
 * Writes pay from a job's payslips in one step: the job is held while `plan` checks that what the person saw is still what the
 * payslips and the records give, so nothing typed in between is written over. `plan` answers null when it is not, and nothing is written.
 */
async function takePay(db: Db, sourceId: string, year: number, today: string, plan: (looked: Looked) => PayWrites | null): Promise<TakenPay> {
  return db.transaction(async (tx) => {
    const { personId, kind } = await lockSource(tx, sourceId)
    if (kind !== 'job') throw refuse('Only a job has payslips.')
    const slips = (await payslipMonths(tx, personId, year, today)).find(j => j.sourceId === sourceId)
    const inYear = (await sourcesIn(tx, personId, year)).find(s => s.id === sourceId)
    const writes = slips && inYear ? plan({ slips, inYear }) : null
    if (!writes) throw refuse('Your payslips or your pay changed since. Check it again, then use it.', 409)
    const before = await payEvents(tx, sourceId)
    if (writes.remove.length) await tx.delete(incomeEvents).where(and(eq(incomeEvents.sourceId, sourceId), inArray(incomeEvents.id, writes.remove)))
    if (writes.add.length) await tx.insert(incomeEvents).values(writes.add.map(e => ({ sourceId, kind: e.kind, date: e.date, amountSen: e.amountSen })))
    return { before, after: await payEvents(tx, sourceId) }
  })
}

/**
 * Records the pay levels and bonuses a job's payslips show, because the person pressed for exactly these lines.
 * Each line must still be what the payslips and the records give, or nothing is written.
 * A pay line is only taken away when a line the person saw replaces it.
 */
export async function usePayslipPay(db: Db, sourceId: string, year: number, today: string, taken: readonly PayLine[]): Promise<TakenPay> {
  if (!taken.length) throw refuse('Choose at least one line to use.')
  return takePay(db, sourceId, year, today, ({ slips, inYear }) => {
    const shown = payChanges(year, slips.months, inYear, slips.over)?.lines ?? []
    const stale = taken.some((line) => {
      const now = shown.find(l => l.key === line.key)
      return !now?.differs || canonical(now) !== canonical(line)
    })
    return stale ? null : payWrites(year, slips.months, inYear, slips.over, new Set(taken.map(l => l.key)))
  })
}

/**
 * Records each payslip month of a job with irregular pay as it was paid, because the person pressed for exactly these totals and months.
 * The months without a payslip keep the pay recorded for them. Refused when the payslips and the records no longer give what was seen.
 */
export async function usePayslipMonths(db: Db, sourceId: string, year: number, today: string, seen: PayGap): Promise<TakenPay> {
  return takePay(db, sourceId, year, today, ({ slips, inYear }) => {
    const now = payGap(year, slips.months, inYear)
    return now && canonical(now) === canonical(seen) ? gapWrites(year, slips.months, inYear) : null
  })
}

/**
 * Puts a job's pay lines and bonuses back as they were before the payslips' pay was taken, each with the ID it had.
 * Refused when they are no longer what taking it left, so a change made since is never lost.
 */
export async function undoPayslipPay(db: Db, sourceId: string, { before, after }: TakenPay): Promise<void> {
  await db.transaction(async (tx) => {
    const { kind } = await lockSource(tx, sourceId)
    const now = await payEvents(tx, sourceId)
    if (kind !== 'job' || canonical(now) !== canonical(after)) throw refuse('This job\u2019s pay was changed since, so nothing was put back. Change it on the card instead.', 409)
    if (now.length) await tx.delete(incomeEvents).where(inArray(incomeEvents.id, now.map(e => e.id)))
    if (before.length) await tx.insert(incomeEvents).values(before.map(e => ({ ...e, sourceId })))
  })
}
