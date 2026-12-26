import { and, count, eq, inArray, isNotNull, isNull, like } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documentDistinct, documentLinks, documentPay, documents, incomeSources } from '../../db/schema'
import { paidApart, paidOutDiffers, pairOf } from '../../shared/duplicates'
import { PAY_FIGURES, disagreeLine, totalsOffer, type PayFigure, type PayFigures } from '../../shared/payslip-totals'
import { canonical, found, refuse, type Tx } from './common'
import { lockSource, setSourceYear, sourcesIn } from './income'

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

type Slip = Pick<typeof documentPay.$inferSelect, 'period' | 'readAt' | 'grossSen' | PayFigure> & { id: string, filedUnder: number, receivedAt: Date, totalSen: number | null }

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
 * Two payslips for one month are added together when they are two payslips, and counted once when one is a copy of the other.
 */
export async function payslipMonths(db: Tx, personId: string, year: number, today: string): Promise<JobPayslips[]> {
  const periods = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
  const jobs = (await db.select().from(incomeSources).where(and(eq(incomeSources.personId, personId), eq(incomeSources.kind, 'job')))
    .orderBy(incomeSources.startDate, incomeSources.createdAt, incomeSources.id))
    .filter(j => j.startDate.slice(0, 4) <= String(year) && (j.endDate === null || j.endDate.slice(0, 4) >= String(year)))
  if (!jobs.length) return []
  const heldIn = (job: typeof jobs[number], period: string): boolean => job.startDate.slice(0, 7) <= period && (job.endDate === null || job.endDate.slice(0, 7) >= period)

  const slips: Slip[] = await db.select({
    id: documents.id, filedUnder: documents.year, receivedAt: documents.receivedAt, totalSen: documents.totalSen, period: documentPay.period, readAt: documentPay.readAt,
    grossSen: documentPay.grossSen, pcbSen: documentPay.pcbSen, epfSen: documentPay.epfSen, socsoSen: documentPay.socsoSen,
  }).from(documentPay).innerJoin(documents, eq(documents.id, documentPay.documentId))
    .where(and(eq(documents.personId, personId), isNull(documents.binnedAt), eq(documentPay.form, 'payslip'), like(documentPay.period, `${year}-%`)))
  const ids = slips.map(s => s.id)
  const links = ids.length
    ? await db.select({ documentId: documentLinks.documentId, sourceId: documentLinks.sourceId }).from(documentLinks)
        .where(and(inArray(documentLinks.documentId, ids), isNotNull(documentLinks.sourceId)))
    : []
  // What the person said in Records about two documents that looked like one holds here too.
  const different = new Set((ids.length ? await db.select().from(documentDistinct).where(inArray(documentDistinct.a, ids)) : []).map(({ a, b }) => `${a} ${b}`))
  const saidDifferent = (one: Slip, other: Slip): boolean => different.has(Object.values(pairOf(one.id, other.id)).join(' '))
  // The one read last comes first, so it is the one a month opens.
  const newestFirst = [...slips].sort((a, b) => b.readAt.getTime() - a.readAt.getTime() || b.receivedAt.getTime() - a.receivedAt.getTime() || (a.id < b.id ? 1 : -1))
  const jobsOf = (slip: Slip): string[] => {
    const attached = links.filter(l => l.documentId === slip.id).map(l => l.sourceId)
    if (attached.length) return jobs.filter(j => attached.includes(j.id)).map(j => j.id)
    const held = jobs.filter(j => slip.period !== null && heldIn(j, slip.period))
    return held.length === 1 ? held.map(j => j.id) : []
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
      if (unclear.length) return { state: 'disagree', documentIds: here(own), slips: own.length, grossSen: null, unclear, apart }
      if (counted.length) return { state: 'found', documentIds: here(counted), slips: counted.length, grossSen: sum(counted.map(s => s.grossSen)), unclear, apart }
      // This month's payslip comes at the end of it, so it is not missing yet.
      return { state: heldIn(job, period) && period < today.slice(0, 7) ? 'missing' : 'outside', documentIds: [], slips: 0, grossSen: null, unclear, apart }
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

/** The income documents of a year whose pay figures were never read, which may be the months that look missing. */
export async function unreadPayslips(db: Db, personId: string, year: number): Promise<number> {
  const [row] = await db.select({ n: count() }).from(documents).leftJoin(documentPay, eq(documentPay.documentId, documents.id))
    .where(and(eq(documents.personId, personId), eq(documents.year, year), eq(documents.kind, 'income'), isNull(documents.binnedAt), isNull(documents.damagedAt), isNull(documentPay.documentId)))
  return row?.n ?? 0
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
