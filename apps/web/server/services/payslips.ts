import { and, count, eq, inArray, isNotNull, isNull, like } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documentLinks, documentPay, documents, incomeSources } from '../../db/schema'
import { PAY_FIGURES, totalsOffer, type PayFigure, type PayFigures } from '../../shared/payslip-totals'
import { canonical, found, refuse } from './common'
import { setSourceYear, sourcesIn } from './income'

export interface PayslipMonth {
  /** `found`: a payslip with figures is kept. `missing`: one is expected and none is. `outside`: none is expected, before the job, after it, or not yet. */
  state: 'found' | 'missing' | 'outside'
  /** The payslip, when it is filed under this year so that Records can open it from here. */
  documentId: string | null
  /** The pay before anything was taken off, as the kept payslip shows it. Null without a payslip, or when it shows none. */
  grossSen: number | null
}

/** The payslips kept for one job in one year. Nothing here is counted as income or as tax paid until the person accepts the totals. */
export interface JobPayslips {
  sourceId: string
  /** Twelve, January first. */
  months: PayslipMonth[]
  found: number
  /** The months a payslip is due for, and any other month that has one. */
  expected: number
  /** The year is over, or the job has ended: no more payslips are coming, so the totals can stand for the year. */
  over: boolean
  /** Every month of the job in this year has a payslip, and no more are coming. Only then can the totals be used. */
  complete: boolean
  /** Added up over one payslip a month. Null when none of them had the figure. */
  pcbSen: number | null
  epfSen: number | null
  socsoSen: number | null
}

const sum = (amounts: (number | null)[]): number | null => amounts.some(a => a !== null) ? amounts.reduce<number>((n, a) => n + (a ?? 0), 0) : null

/**
 * Which months of a year each job has a payslip for, from the figures an AI reading kept.
 * A payslip counts for the job it is attached to. One attached to nothing counts for the job the person had that month, when there was only one.
 */
export async function payslipMonths(db: Db, personId: string, year: number, today: string): Promise<JobPayslips[]> {
  const periods = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
  const jobs = (await db.select().from(incomeSources).where(and(eq(incomeSources.personId, personId), eq(incomeSources.kind, 'job')))
    .orderBy(incomeSources.startDate, incomeSources.createdAt, incomeSources.id))
    .filter(j => j.startDate.slice(0, 4) <= String(year) && (j.endDate === null || j.endDate.slice(0, 4) >= String(year)))
  if (!jobs.length) return []
  const heldIn = (job: typeof jobs[number], period: string): boolean => job.startDate.slice(0, 7) <= period && (job.endDate === null || job.endDate.slice(0, 7) >= period)

  const slips = await db.select({
    id: documents.id, filedUnder: documents.year, receivedAt: documents.receivedAt, period: documentPay.period, readAt: documentPay.readAt,
    grossSen: documentPay.grossSen, pcbSen: documentPay.pcbSen, epfSen: documentPay.epfSen, socsoSen: documentPay.socsoSen,
  }).from(documentPay).innerJoin(documents, eq(documents.id, documentPay.documentId))
    .where(and(eq(documents.personId, personId), isNull(documents.binnedAt), eq(documentPay.form, 'payslip'), like(documentPay.period, `${year}-%`)))
  const links = slips.length
    ? await db.select({ documentId: documentLinks.documentId, sourceId: documentLinks.sourceId }).from(documentLinks)
        .where(and(inArray(documentLinks.documentId, slips.map(s => s.id)), isNotNull(documentLinks.sourceId)))
    : []
  // The one read last comes first, so it is the one a month keeps.
  const newestFirst = [...slips].sort((a, b) => b.readAt.getTime() - a.readAt.getTime() || b.receivedAt.getTime() - a.receivedAt.getTime() || (a.id < b.id ? 1 : -1))
  const jobsOf = (slip: typeof slips[number]): string[] => {
    const attached = links.filter(l => l.documentId === slip.id).map(l => l.sourceId)
    if (attached.length) return jobs.filter(j => attached.includes(j.id)).map(j => j.id)
    const held = jobs.filter(j => slip.period !== null && heldIn(j, slip.period))
    return held.length === 1 ? held.map(j => j.id) : []
  }
  const owned = newestFirst.map(slip => ({ slip, jobIds: jobsOf(slip) }))

  return jobs.map((job) => {
    const kept = periods.map(period => owned.find(o => o.slip.period === period && o.jobIds.includes(job.id))?.slip)
    const months = periods.map((period, i): PayslipMonth => {
      const slip = kept[i]
      if (slip) return { state: 'found', documentId: slip.filedUnder === year ? slip.id : null, grossSen: slip.grossSen }
      // This month's payslip comes at the end of it, so it is not missing yet.
      return { state: heldIn(job, period) && period < today.slice(0, 7) ? 'missing' : 'outside', documentId: null, grossSen: null }
    })
    const read = kept.flatMap(slip => slip ? [slip] : [])
    // A year still running is never the year's figure, even with a payslip for every month so far.
    const over = today > `${year}-12-31` || (job.endDate !== null && job.endDate < today)
    return {
      sourceId: job.id, months, found: read.length, expected: months.filter(m => m.state !== 'outside').length,
      over, complete: over && read.length > 0 && periods.every((period, i) => !heldIn(job, period) || kept[i] !== undefined),
      pcbSen: sum(read.map(s => s.pcbSen)), epfSen: sum(read.map(s => s.epfSen)), socsoSen: sum(read.map(s => s.socsoSen)),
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
 */
export async function acceptPayslipTotals(db: Db, sourceId: string, year: number, today: string, accepted: Partial<Record<PayFigure, number>>): Promise<AcceptedTotals> {
  const [source] = await db.select().from(incomeSources).where(eq(incomeSources.id, sourceId))
  const { personId, kind } = found(source, 'income')
  if (kind !== 'job') throw refuse('Only a job has payslips.')
  const slips = (await payslipMonths(db, personId, year, today)).find(j => j.sourceId === sourceId)
  const inYear = (await sourcesIn(db, personId, year)).find(s => s.id === sourceId)
  const offer = slips && inYear ? totalsOffer(slips, inYear.figures, inYear.basis === 'ea') : null
  if (!offer || !('write' in offer)) {
    throw refuse(offer?.state === 'matches' ? 'These are already the figures in use.'
      : offer?.state === 'ea' ? 'The figures from your EA form are in use, so the payslips do not replace them.'
        : 'The payslip totals can be used once the year is over and every month\u2019s payslip is read.')
  }
  const given = Object.fromEntries(PAY_FIGURES.flatMap(key => accepted[key] === undefined ? [] : [[key, accepted[key]]]))
  if (canonical(given) !== canonical(offer.write)) throw refuse('Your payslips add up differently now. Check the new totals, then use them.', 409)
  await setSourceYear(db, sourceId, year, offer.write)
  return { previous: offer.previous }
}
