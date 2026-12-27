import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import { documentLinks, documentPay, documents } from '../db/schema'
import { incomeMonths } from '../app/utils/home'
import { jobOfferLine } from '../app/utils/payslip'
import { addSource, purgeRemovedSources, removeSource, restoreSource } from '../server/services/income'
import { acceptJobOffer, payslipJobOffers } from '../server/services/payslip-jobs'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { yearView } from '../server/services/year'
import { checkYear } from '../server/services/year-checks'
import { jobOffers } from '../shared/payslip-jobs'
import { RM, emptyTables, testDb } from './db'

const TODAY = '2026-12-27'
let db: Db
let personId: string
beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  personId = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  for (const year of [2024, 2025, 2026]) await savePersonYear(db, personId, year, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
})

let n = 0
interface Slip { gross?: number, employer?: string | null, taxNo?: string | null, epfNo?: string | null, pcb?: number }
/** A payslip as an AI reading left it. */
async function slip(period: string, { gross = 6000, employer = 'Contoso Sdn Bhd', taxNo = 'E9100000001', epfNo = null, pcb = 250 }: Slip = {}): Promise<string> {
  const year = Number(period.slice(0, 4))
  const [row] = await db.insert(documents).values({ personId, year, sha256: `hash-${n++}`, mime: 'application/pdf', sizeBytes: 1, fileName: 'Payslip.pdf', kind: 'income' }).returning({ id: documents.id })
  if (!row) throw new Error('no document')
  await db.insert(documentPay).values({ documentId: row.id, form: 'payslip', period, year, employer, grossSen: RM(gross), pcbSen: RM(pcb), epfSen: RM(gross * 0.11), socsoSen: RM(29.75), employerTaxNo: taxNo, employerEpfNo: epfNo })
  return row.id
}
const months = (year: number, from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, i) => `${year}-${String(from + i).padStart(2, '0')}`)
const loose = (id: string, period: string, more: Partial<Parameters<typeof jobOffers>[0][number]> = {}) => ({ id, period, grossSen: RM(6000), employer: 'Contoso Sdn Bhd', taxNo: null, epfNo: null, ...more })

describe('grouping payslips by employer', () => {
  it('makes one offer of payslips that share a number, whatever name is printed, and one for each other employer', () => {
    const offers = jobOffers([
      loose('a', '2026-01', { taxNo: 'E1', employer: 'Contoso Sdn Bhd' }), loose('b', '2026-02', { taxNo: 'E1', employer: 'CONTOSO SDN. BHD. (123456-X)' }),
      loose('c', '2026-03', { taxNo: 'E1', epfNo: 'K9' }), loose('d', '2026-04', { epfNo: 'K9', employer: 'Contoso' }), loose('e', '2026-05'),
      loose('f', '2026-02', { employer: 'Fabrikam Engineering', grossSen: RM(900) }), loose('g', '2026-03', { employer: null }),
    ])
    expect(offers.map(o => [o.key, o.name, o.documentIds.join('')])).toEqual([['tax:E1', 'Contoso Sdn Bhd', 'abcde'], ['name:fabrikam engineering', 'Fabrikam Engineering', 'f']])
    expect(offers[0]).toMatchObject({ first: '2026-01', last: '2026-05', years: [{ year: 2026, slips: 5, grossSen: RM(30_000) }] })
  })
  it('counts a payslip kept twice once, and a bonus slip of the same month as more pay', () => {
    const [offer] = jobOffers([loose('a', '2026-01', { taxNo: 'E1' }), loose('b', '2026-01', { taxNo: 'E1' }), loose('c', '2026-12', { taxNo: 'E1' }), loose('d', '2026-12', { taxNo: 'E1', grossSen: RM(3000) })])
    expect(offer?.years).toEqual([{ year: 2026, slips: 4, grossSen: RM(15_000) }])
  })
})

describe('how an offer reads', () => {
  it('names the payslips, their months, and the pay of the latest year', () => {
    const offer = { documentIds: Array.from({ length: 9 }, (_, i) => `d${i}`), first: '2026-01', last: '2026-09', years: [{ year: 2026, slips: 9, grossSen: RM(54_000) }] }
    expect(jobOfferLine(offer, TODAY)).toBe('9 payslips, Jan to Sep 2026 · RM 54,000 so far')
    expect(jobOfferLine({ ...offer, first: '2024-02', years: [{ year: 2024, slips: 11, grossSen: RM(55_000) }, ...offer.years] }, '2027-01-05')).toBe('9 payslips, Feb 2024 to Sep 2026 · RM 54,000 in 2026')
  })
})

describe('a job offered from payslips that belong to no job', () => {
  it('offers one job for 31 payslips over three years, and adds nothing until it is accepted', async () => {
    for (const p of [...months(2024, 2, 12), ...months(2025, 1, 11), ...months(2026, 1, 9)]) await slip(p, { gross: p < '2025-07' ? 5000 : 6000 })
    const [offer, ...more] = await payslipJobOffers(db, personId)
    expect(more).toEqual([])
    expect(offer).toMatchObject({
      key: 'tax:E9100000001', name: 'Contoso Sdn Bhd', first: '2024-02', last: '2026-09',
      years: [{ year: 2024, slips: 11, grossSen: RM(55_000) }, { year: 2025, slips: 11, grossSen: RM(60_000) }, { year: 2026, slips: 9, grossSen: RM(54_000) }],
    })
    expect(offer?.documentIds).toHaveLength(31)
    const before = await yearView(db, personId, 2026, TODAY)
    expect(before.sources).toEqual([])
    expect(before.jobOffers).toHaveLength(1)
    const [finding] = await checkYear(db, personId, 2026, { today: TODAY, only: ['payslipsNoJob'] })
    expect(finding).toMatchObject({ severity: 'fix', title: 'Payslips that belong to no job', action: { to: '/income' } })
    expect(finding?.detail).toBe('Contoso Sdn Bhd: 31 payslips, February 2024 to September 2026, and no job recorded for them. None of their pay is counted until you add the job.')
  })
  it('creates the job with its pay, rise and tax from the payslips, and leaves nothing to offer', async () => {
    for (const p of [...months(2024, 2, 12), ...months(2025, 1, 12), ...months(2026, 1, 9)]) await slip(p, { gross: p < '2025-07' ? 5000 : 6000 })
    await slip('2025-12', { gross: 4000, pcb: 400 })
    const [offer] = await payslipJobOffers(db, personId)
    const { sourceId } = await acceptJobOffer(db, personId, offer!, TODAY)

    const y2024 = await yearView(db, personId, 2024, TODAY)
    expect(y2024.sources[0]).toMatchObject({ id: sourceId, name: 'Contoso Sdn Bhd', startDate: '2024-02-01', endDate: null, sen: RM(55_000), basis: 'estimate' })
    // A complete year: February to December, eleven payslips, so what they took from pay counts.
    expect(y2024.sources[0]?.figures).toMatchObject({ pcbSen: RM(2750), epfSen: RM(6050) })
    const y2025 = await yearView(db, personId, 2025, TODAY)
    // Six months at 5,000, six at 6,000, and the bonus on December's second payslip.
    expect(y2025.sources[0]?.sen).toBe(RM(70_000))
    expect(y2025.sources[0]?.events.filter(e => e.kind === 'bonus').map(e => e.amountSen)).toEqual([RM(4000)])
    expect(y2025.sources[0]?.figures.pcbSen).toBe(RM(12 * 250 + 400))
    const y2026 = await yearView(db, personId, 2026, TODAY)
    // The year is still running: the pay is recorded, and no tax taken is counted from part of a year.
    expect(y2026.sources[0]).toMatchObject({ monthlySen: RM(6000), sen: RM(72_000) })
    expect(y2026.sources[0]?.figures.pcbSen).toBeNull()
    expect(y2026.payslips[0]).toMatchObject({ found: 9, expected: 11 })
    expect(y2026.jobOffers).toEqual([])
    expect(await db.select().from(documentLinks)).toHaveLength(33)

    // Removed, the job can still be put back, so its payslips are not offered as a new job. They are once it is deleted for good.
    await removeSource(db, sourceId, new Date('2026-11-01T00:00:00Z'))
    expect(await payslipJobOffers(db, personId)).toEqual([])
    expect((await yearView(db, personId, 2026, TODAY)).jobOffers).toEqual([])
    await restoreSource(db, sourceId)
    expect(await payslipJobOffers(db, personId)).toEqual([])
    expect(await db.select().from(documentLinks)).toHaveLength(33)
    await removeSource(db, sourceId, new Date('2026-11-01T00:00:00Z'))
    expect(await purgeRemovedSources(db, new Date('2026-12-27T00:00:00Z'))).toBe(1)
    expect(await payslipJobOffers(db, personId)).toHaveLength(1)
  })
  it('records each month as paid when the pay has no level', async () => {
    const gross = [5200, 3100, 2400, 6100, 4300, 2900]
    for (const [i, p] of months(2026, 1, 6).entries()) await slip(p, { gross: gross[i]! })
    const [offer] = await payslipJobOffers(db, personId)
    await acceptJobOffer(db, personId, offer!, TODAY)
    const view = await yearView(db, personId, 2026, TODAY)
    // Each payslip month as it was paid, and the months still to come at the middle one.
    expect(view.sources[0]?.sen).toBe(RM(24_000 + 6 * 3100))
    expect(incomeMonths(2026, view.sources, TODAY).months.map(m => m.paySen / 100)).toEqual([...gross, 3100, 3100, 3100, 3100, 3100, 3100])
  })
  it('makes two offers for two employers, and refuses a press on payslips that changed since', async () => {
    for (const p of months(2026, 1, 3)) await slip(p)
    for (const p of months(2026, 1, 2)) await slip(p, { employer: 'Fabrikam Engineering', taxNo: 'E9100000002', gross: 1500 })
    const offers = await payslipJobOffers(db, personId)
    expect(offers.map(o => o.name).sort()).toEqual(['Contoso Sdn Bhd', 'Fabrikam Engineering'])
    const contoso = offers.find(o => o.name === 'Contoso Sdn Bhd')!
    await slip('2026-04')
    await expect(acceptJobOffer(db, personId, contoso, TODAY)).rejects.toThrow('changed since')
    expect((await yearView(db, personId, 2026, TODAY)).sources).toEqual([])
  })
  it('leaves payslips that an existing job can count to the matching there is', async () => {
    await addSource(db, { personId, kind: 'job', name: 'Acme', startDate: '2026-01-01', endDate: '2026-06-30', monthlySen: RM(6000) })
    for (const p of months(2026, 1, 6)) await slip(p, { employer: 'Acme Sdn Bhd', taxNo: 'E77' })
    // After Acme ended: the same employer's number is still Acme's, another employer's is a job to offer.
    await slip('2026-07', { employer: 'Acme Sdn Bhd', taxNo: 'E77' })
    for (const p of months(2026, 8, 9)) await slip(p, { employer: 'Fabrikam Engineering', taxNo: 'E88' })
    const offers = await payslipJobOffers(db, personId)
    expect(offers.map(o => [o.name, o.first, o.documentIds.length])).toEqual([['Fabrikam Engineering', '2026-08', 2]])
  })
  it('skips payslips in the bin and pay documents that are not payslips', async () => {
    const id = await slip('2026-01')
    await db.update(documents).set({ binnedAt: new Date() }).where(eq(documents.id, id))
    const ea = await slip('2026-02')
    await db.update(documentPay).set({ form: 'EA' }).where(eq(documentPay.documentId, ea))
    expect(await payslipJobOffers(db, personId)).toEqual([])
  })
})
