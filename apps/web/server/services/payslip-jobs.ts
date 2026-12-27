import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documentLinks, documentPay, documentRefusals, documents, incomeEvents, incomeSources } from '../../db/schema'
import { gapWrites, payWrites } from '../../shared/pay-levels'
import { jobOffers, type JobOffer, type LooseSlip } from '../../shared/payslip-jobs'
import { totalsOffer } from '../../shared/payslip-totals'
import { refuse, type Tx } from './common'
import { addSource, setSourceYear, sourcesIn } from './income'
import { payslipMonths } from './payslips'

/**
 * The jobs a person's payslips show that are not in the records. A payslip is left to the matching that already exists when it is
 * attached to a job, when a job was held in its month, or when it carries an employer's number seen on a payslip a job counts.
 */
export async function payslipJobOffers(db: Tx, personId: string): Promise<JobOffer[]> {
  const slips = await db.select({
    id: documents.id, period: documentPay.period, grossSen: documentPay.grossSen, employer: documentPay.employer, vendor: documents.vendor,
    taxNo: documentPay.employerTaxNo, epfNo: documentPay.employerEpfNo,
  }).from(documentPay).innerJoin(documents, eq(documents.id, documentPay.documentId))
    .where(and(eq(documents.personId, personId), isNull(documents.binnedAt), eq(documentPay.form, 'payslip'), isNotNull(documentPay.period)))
  if (!slips.length) return []
  // A job that was removed and can still be put back is among them: its payslips are not offered as a new job, which putting it back would double.
  const jobs = await db.select().from(incomeSources).where(and(eq(incomeSources.personId, personId), eq(incomeSources.kind, 'job')))
  const linked = new Set((await db.select({ documentId: documentLinks.documentId }).from(documentLinks)
    .where(and(inArray(documentLinks.documentId, slips.map(s => s.id)), isNotNull(documentLinks.sourceId)))).map(l => l.documentId))
  // A payslip the person took off a job is not that job's, so a job held in its month does not keep it from being offered as a new one.
  const refused = new Set((await db.select({ documentId: documentRefusals.documentId, sourceId: documentRefusals.sourceId }).from(documentRefusals)
    .where(and(inArray(documentRefusals.documentId, slips.map(s => s.id)), isNotNull(documentRefusals.sourceId)))).map(r => `${r.documentId} ${r.sourceId}`))
  const held = (period: string, id: string): boolean => jobs.some(j => j.startDate.slice(0, 7) <= period && (j.endDate === null || j.endDate.slice(0, 7) >= period) && !refused.has(`${id} ${j.id}`))
  const numbersOf = (s: typeof slips[number]): string[] => [...(s.taxNo ? [`tax:${s.taxNo}`] : []), ...(s.epfNo ? [`epf:${s.epfNo}`] : [])]
  const owned = slips.filter(s => linked.has(s.id) || (s.period !== null && held(s.period, s.id)))
  const known = new Set(owned.flatMap(numbersOf))
  const loose = slips.flatMap((s): LooseSlip[] => s.period === null || owned.includes(s) || numbersOf(s).some(n => known.has(n))
    ? [] : [{ id: s.id, period: s.period, grossSen: s.grossSen, employer: s.employer ?? s.vendor, taxNo: s.taxNo, epfNo: s.epfNo }])
  return jobOffers(loose)
}

/**
 * Adds the job an offer names, because the person pressed for exactly these payslips: the job starts with its first payslip month
 * and is still running, the payslips are attached to it, and each year's pay levels, bonuses and, where a year is complete, the tax,
 * EPF and SOCSO are taken from them the way the Income page takes them. Refused when the payslips are no longer the ones seen.
 */
export async function acceptJobOffer(db: Db, personId: string, seen: Pick<JobOffer, 'key' | 'documentIds'>, today: string): Promise<{ sourceId: string }> {
  return db.transaction(async (tx) => {
    const offer = (await payslipJobOffers(tx, personId)).find(o => o.key === seen.key)
    if (!offer || offer.documentIds.join() !== [...seen.documentIds].sort().join()) throw refuse('Your payslips changed since. Check the job again, then add it.', 409)
    const source = await addSource(tx as Db, { personId, kind: 'job', name: offer.name, startDate: `${offer.first}-01`, endDate: null })
    await tx.insert(documentLinks).values(offer.documentIds.map(documentId => ({ documentId, sourceId: source.id })))
    const state = async (year: number) => ({
      slips: (await payslipMonths(tx, personId, year, today)).find(j => j.sourceId === source.id),
      inYear: (await sourcesIn(tx, personId, year)).find(s => s.id === source.id),
    })
    for (const { year } of offer.years) {
      let { slips, inYear } = await state(year)
      if (!slips || !inYear) continue
      let writes = payWrites(year, slips.months, inYear, slips.over)
      if (!writes.add.length && !inYear.pay.length) {
        // Pay too irregular to have levels: the middle payslip month gives a pay line to start from, and each other month is then recorded as paid.
        const paid = slips.months.flatMap((m, i) => m.state === 'found' && m.grossSen !== null && m.grossSen > 0 ? [{ month: i + 1, grossSen: m.grossSen }] : [])
        const [first] = paid
        const middle = [...paid].sort((a, b) => a.grossSen - b.grossSen)[Math.ceil(paid.length / 2) - 1]
        if (!first || !middle) continue
        await tx.insert(incomeEvents).values({ sourceId: source.id, kind: 'rate', date: `${year}-${String(first.month).padStart(2, '0')}-01`, amountSen: middle.grossSen })
        ;({ slips, inYear } = await state(year))
        if (!slips || !inYear) continue
        writes = gapWrites(year, slips.months, inYear)
      }
      if (writes.remove.length) await tx.delete(incomeEvents).where(and(eq(incomeEvents.sourceId, source.id), inArray(incomeEvents.id, writes.remove)))
      if (writes.add.length) await tx.insert(incomeEvents).values(writes.add.map(e => ({ sourceId: source.id, kind: e.kind, date: e.date, amountSen: e.amountSen })))
      const totals = totalsOffer(slips, inYear.figures, false)
      if ('write' in totals) await setSourceYear(tx, source.id, year, totals.write)
    }
    return { sourceId: source.id }
  })
}

