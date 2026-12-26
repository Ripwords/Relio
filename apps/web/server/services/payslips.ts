import { and, eq, inArray, isNotNull, isNull, like } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documentLinks, documentPay, documents, incomeSources } from '../../db/schema'

export interface PayslipMonth {
  /** `found`: a payslip with figures is kept. `missing`: one is expected and none is. `outside`: none is expected, before the job, after it, or not yet. */
  state: 'found' | 'missing' | 'outside'
  /** The payslip, when it is filed under this year so that Records can open it from here. */
  documentId: string | null
}

/** The payslips kept for one job in one year. For looking at only: nothing here is counted as income or as tax paid. */
export interface JobPayslips {
  sourceId: string
  /** Twelve, January first. */
  months: PayslipMonth[]
  found: number
  /** The months a payslip is due for, and any other month that has one. */
  expected: number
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
    pcbSen: documentPay.pcbSen, epfSen: documentPay.epfSen, socsoSen: documentPay.socsoSen,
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
      if (slip) return { state: 'found', documentId: slip.filedUnder === year ? slip.id : null }
      // This month's payslip comes at the end of it, so it is not missing yet.
      return { state: heldIn(job, period) && period < today.slice(0, 7) ? 'missing' : 'outside', documentId: null }
    })
    const found = kept.flatMap(slip => slip ? [slip] : [])
    return {
      sourceId: job.id, months, found: found.length, expected: months.filter(m => m.state !== 'outside').length,
      pcbSen: sum(found.map(s => s.pcbSen)), epfSen: sum(found.map(s => s.epfSen)), socsoSen: sum(found.map(s => s.socsoSen)),
    }
  })
}
