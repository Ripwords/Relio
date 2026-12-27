import { asc, eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { documentLinks, documentPay, documents, incomeEvents } from '../db/schema'
import { addEvent, addSource, setSourceYear, type NewSource } from '../server/services/income'
import { payslipMonths, undoPayslipPay, usePayslipPay } from '../server/services/payslips'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { yearView } from '../server/services/year'
import { payChanges, type PayLine } from '../shared/pay-levels'
import { RM, emptyTables, testDb } from './db'

const TODAY = '2026-09-10'
let db: Db
let personId: string
beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  personId = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  await savePersonYear(db, personId, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
})

const job = async (input: Partial<Omit<NewSource, 'personId' | 'kind'>> = {}): Promise<string> =>
  (await addSource(db, { personId, kind: 'job', name: 'Contoso Sdn Bhd', startDate: '2024-01-01', monthlySen: RM(5000), ...input })).id

let n = 0
interface Slip { sourceId?: string, gross?: number, basic?: number | null, taxNo?: string | null, epfNo?: string | null, net?: number | null }
/** A payslip as an AI reading left it. One read before basic salary was kept has none. */
async function slip(period: string, { sourceId, gross = 5000, basic = null, taxNo = null, epfNo = null, net = null }: Slip = {}): Promise<string> {
  const [row] = await db.insert(documents).values({
    personId, year: Number(period.slice(0, 4)), sha256: `hash-${n++}`, mime: 'application/pdf', sizeBytes: 1, fileName: 'Payslip.pdf', kind: 'income', totalSen: net === null ? null : RM(net),
  }).returning({ id: documents.id })
  if (!row) throw new Error('no document')
  await db.insert(documentPay).values({
    documentId: row.id, form: 'payslip', period, year: Number(period.slice(0, 4)), employer: 'Contoso Sdn Bhd', grossSen: RM(gross), pcbSen: RM(100), epfSen: RM(550), socsoSen: RM(30),
    basicSen: basic === null ? null : RM(basic), employerTaxNo: taxNo, employerEpfNo: epfNo, detailsRead: basic !== null,
  })
  if (sourceId) await db.insert(documentLinks).values({ documentId: row.id, sourceId })
  return row.id
}
const month = (m: number): string => `2026-${String(m).padStart(2, '0')}`
/** January to June at one pay, a bonus in March, and a rise from July. */
async function riseAndBonus(sourceId?: string): Promise<void> {
  for (let m = 1; m <= 8; m++) await slip(month(m), { sourceId, gross: (m < 7 ? 5000 : 6200) + (m === 3 ? 8000 : 0), basic: m < 7 ? 5000 : 6200 })
}
/** What the Income card works out for a job, from what the server gives it. */
async function shown(sourceId: string, today = TODAY) {
  const view = await yearView(db, personId, 2026, today)
  const [source, slips] = [view.sources.find(s => s.id === sourceId), view.payslips.find(p => p.sourceId === sourceId)]
  return { source: source!, lines: source && slips ? payChanges(2026, slips.months, source, slips.over)?.lines ?? null : null }
}
const differing = (lines: PayLine[] | null): PayLine[] => (lines ?? []).filter(l => l.differs)
const events = async (sourceId: string) => db.select().from(incomeEvents).where(eq(incomeEvents.sourceId, sourceId)).orderBy(asc(incomeEvents.date), asc(incomeEvents.id))

describe('pay and bonuses taken from a job\u2019s payslips', () => {
  it('shows the levels and the bonus, marks what the records lack, and writes all of it in one press', async () => {
    const acme = await job()
    await riseAndBonus()
    const { source, lines } = await shown(acme)
    expect(lines?.map(l => [l.key, l.amountSen, l.date, l.differs, l.replaces])).toEqual([
      ['pay:1', RM(5000), '2026-01-01', false, []], ['pay:7', RM(6200), '2026-07-01', true, [RM(5000)]], ['bonus:3', RM(8000), '2026-03-31', true, []],
    ])
    expect(source.sen).toBe(RM(60_000))
    await usePayslipPay(db, acme, 2026, TODAY, differing(lines))
    const after = await shown(acme)
    expect(after.lines).toBeNull()
    expect(after.source.pay.map(p => [p.from, p.monthlySen])).toEqual([['2024-01-01', RM(5000)], ['2026-07-01', RM(6200)]])
    expect(after.source.events.filter(e => e.kind === 'bonus').map(e => [e.date, e.amountSen])).toEqual([['2026-03-31', RM(8000)]])
    expect(after.source.sen).toBe(RM(5000 * 6 + 6200 * 6 + 8000))
  })

  it('says nothing when the records already say it, or a bonus is already recorded that month', async () => {
    const acme = await job({ pay: [{ from: '2026-07-01', monthlySen: RM(6200) }], bonuses: [{ date: '2026-03-20', amountSen: RM(8000) }] })
    await riseAndBonus()
    expect((await shown(acme)).lines).toBeNull()
    await expect(usePayslipPay(db, acme, 2026, TODAY, [])).rejects.toMatchObject({ statusCode: 422 })
  })

  it('replaces a line the person typed and puts everything back exactly on Undo', async () => {
    const acme = await job({ startDate: '2026-01-01', monthlySen: RM(9500), bonuses: [{ date: '2026-03-10', amountSen: RM(2000) }] })
    await addEvent(db, acme, { kind: 'bonus', date: '2026-05-05', amountSen: RM(300), label: 'Spot award' })
    await riseAndBonus()
    const before = await events(acme)
    const { lines } = await shown(acme)
    expect(differing(lines).map(l => [l.key, l.amountSen, l.replaces])).toEqual([['pay:1', RM(5000), [RM(9500)]], ['pay:7', RM(6200), [RM(9500)]], ['bonus:3', RM(8000), [RM(2000)]]])
    const done = await usePayslipPay(db, acme, 2026, TODAY, differing(lines))
    expect((await events(acme)).map(e => [e.kind, e.date, e.amountSen, e.label])).toEqual([
      ['rate', '2026-01-01', RM(5000), null], ['bonus', '2026-03-10', RM(8000), null], ['bonus', '2026-05-05', RM(300), 'Spot award'], ['rate', '2026-07-01', RM(6200), null],
    ])
    await undoPayslipPay(db, acme, done)
    expect(await events(acme)).toEqual(before)
    expect(differing((await shown(acme)).lines)).toHaveLength(3)
  })

  it('takes only the lines pressed for', async () => {
    const acme = await job()
    await riseAndBonus()
    const { lines } = await shown(acme)
    await usePayslipPay(db, acme, 2026, TODAY, differing(lines).filter(l => l.kind === 'bonus'))
    const after = await shown(acme)
    expect(after.source.pay).toHaveLength(1)
    expect(differing(after.lines).map(l => l.key)).toEqual(['pay:7'])
  })

  it('refuses with 409, and writes nothing, when the payslips or the pay changed since the person looked', async () => {
    const acme = await job()
    await riseAndBonus()
    const { lines } = await shown(acme)
    const before = await events(acme)
    // A payslip for July turns out to be a one-off: the rise is gone.
    await db.update(documentPay).set({ basicSen: RM(5000), grossSen: RM(5000) }).where(eq(documentPay.period, '2026-08'))
    await expect(usePayslipPay(db, acme, 2026, TODAY, differing(lines))).rejects.toMatchObject({ statusCode: 409 })
    expect(await events(acme)).toEqual(before)
    await expect(usePayslipPay(db, acme, 2026, TODAY, [{ ...differing((await shown(acme)).lines)[0]!, amountSen: RM(1) }])).rejects.toMatchObject({ statusCode: 409 })
    expect(await events(acme)).toEqual(before)
  })

  it('refuses to undo with 409 once the job\u2019s pay was changed again, and leaves that change', async () => {
    const acme = await job()
    await riseAndBonus()
    const done = await usePayslipPay(db, acme, 2026, TODAY, differing((await shown(acme)).lines))
    await addEvent(db, acme, { kind: 'bonus', date: '2026-08-08', amountSen: RM(100) })
    const changed = await events(acme)
    await expect(undoPayslipPay(db, acme, done)).rejects.toMatchObject({ statusCode: 409 })
    expect(await events(acme)).toEqual(changed)
    // Nor does it put back into a job what was never its own.
    const other = await job({ name: 'Fabrikam Bhd' })
    await expect(undoPayslipPay(db, other, done)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('says and writes nothing once the EA form\u2019s total is in use', async () => {
    const acme = await job()
    await riseAndBonus()
    const { lines } = await shown(acme, '2027-02-01')
    expect(differing(lines)).not.toHaveLength(0)
    await setSourceYear(db, acme, 2026, { totalSen: RM(77_000) })
    expect((await shown(acme, '2027-02-01')).lines).toBeNull()
    await expect(usePayslipPay(db, acme, 2026, '2027-02-01', differing(lines))).rejects.toMatchObject({ statusCode: 409 })
  })

  it('still counts the payslip totals as before: taking pay lines does not touch the year\u2019s tax, EPF and SOCSO', async () => {
    const acme = await job()
    await riseAndBonus()
    await setSourceYear(db, acme, 2026, { pcbSen: RM(800), epfSen: RM(4400), socsoSen: RM(240) })
    await usePayslipPay(db, acme, 2026, TODAY, differing((await shown(acme)).lines))
    const { source } = await shown(acme)
    expect(source.figures).toEqual({ totalSen: null, pcbSen: RM(800), epfSen: RM(4400), socsoSen: RM(240) })
    expect(source.basis).toBe('estimate')
  })

  it('works from gross alone for payslips read before basic salary was kept', async () => {
    const acme = await job()
    for (let m = 1; m <= 8; m++) await slip(month(m), { gross: (m < 7 ? 5000 : 6200) + (m === 3 ? 8000 : 0) })
    const [found] = await payslipMonths(db, personId, 2026, TODAY)
    expect(found?.months.slice(0, 8).map(m => m.basicSen)).toEqual([null, null, null, null, null, null, null, null])
    expect((await shown(acme)).lines?.map(l => [l.key, l.amountSen, l.differs])).toEqual([['pay:1', RM(5000), false], ['pay:7', RM(6200), true], ['bonus:3', RM(8000), true]])
  })

  it('adds up the basic salary of a month\u2019s payslips, a bonus slip having none', async () => {
    await job()
    await slip('2026-03', { gross: 5000, basic: 5000, net: 4300 })
    await slip('2026-03', { gross: 8000, net: 7000 })
    await slip('2026-04', { gross: 5000 })
    const [found] = await payslipMonths(db, personId, 2026, TODAY)
    expect(found?.months.slice(2, 4).map(m => [m.slips, m.grossSen, m.basicSen])).toEqual([[2, RM(13_000), RM(5000)], [1, RM(5000), null]])
  })
})

describe('which job a payslip is for, from the employer\u2019s number on it', () => {
  const [E1, E2] = ['E9100000000', 'E9200000000']
  const states = (of: { months: { state: string }[] } | undefined): string => (of?.months ?? []).map(m => m.state[0]).join('')
  /** The months of each job named, as letters: found, missing, outside. */
  const both = async (...sourceIds: string[]) => {
    const found = await payslipMonths(db, personId, 2026, TODAY)
    return sourceIds.map(id => states(found.find(f => f.sourceId === id)))
  }

  it('gives an unattached payslip to the job whose payslips carry the same number, when the person had two jobs that month', async () => {
    const contoso = await job({ startDate: '2026-01-01' })
    const fabrikam = await job({ name: 'Fabrikam Bhd', startDate: '2026-01-01' })
    await slip('2026-01', { sourceId: contoso, taxNo: E1 })
    await slip('2026-01', { sourceId: fabrikam, taxNo: E2 })
    await slip('2026-02', { taxNo: E1 })
    await slip('2026-03', { taxNo: E2 })
    // No number, or one never seen: nobody's, as before.
    await slip('2026-04')
    await slip('2026-05', { taxNo: 'E9300000000' })
    expect(await both(contoso, fabrikam)).toEqual(['ffmmmmmmoooo', 'fmfmmmmmoooo'])
  })

  it('gives a payslip with a number not seen before to the one job of that month whose number is not known', async () => {
    // The first job had three months alone, so its number is known. The second started in April, and nothing of it was attached.
    const contoso = await job({ startDate: '2025-01-01' })
    const fabrikam = await job({ name: 'Fabrikam Bhd', startDate: '2026-04-10' })
    for (let m = 1; m <= 6; m++) await slip(month(m), { taxNo: E1 })
    for (let m = 4; m <= 6; m++) await slip(month(m), { taxNo: E2, gross: 3200 })
    expect(await both(contoso, fabrikam)).toEqual(['ffffffmmoooo', 'ooofffmmoooo'])
    // Without a number of its own it could be either job's, and with the other job's number unknown too there is nothing to go by.
    await slip('2026-07')
    expect(await both(contoso, fabrikam)).toEqual(['ffffffmmoooo', 'ooofffmmoooo'])
    // A second new number that month: one of the two is some other employer's, so none of them is placed.
    await slip('2026-05', { taxNo: 'E9300000000', gross: 900 })
    expect(await both(contoso, fabrikam)).toEqual(['ffffffmmoooo', 'ooommmmmoooo'])
  })

  it('places nothing that way with three jobs in the month and two of them unknown', async () => {
    const contoso = await job({ startDate: '2025-01-01' })
    const fabrikam = await job({ name: 'Fabrikam Bhd', startDate: '2026-04-10' })
    const adatum = await job({ name: 'Adatum', startDate: '2026-04-01' })
    for (let m = 1; m <= 4; m++) await slip(month(m), { taxNo: E1 })
    await slip('2026-04', { taxNo: E2 })
    expect(await both(contoso, fabrikam, adatum)).toEqual(['ffffmmmmoooo', 'ooommmmmoooo', 'ooommmmmoooo'])
  })

  it('matches on the EPF number too, and learns from a payslip of another year or of a month with one job', async () => {
    const contoso = await job({ startDate: '2025-01-01' })
    const fabrikam = await job({ name: 'Fabrikam Bhd', startDate: '2026-02-01' })
    // December 2025 and January 2026: only the first job, so today's rule gives it both.
    await slip('2025-12', { epfNo: '019100000' })
    await slip('2026-01', { taxNo: E1 })
    await slip('2026-03', { epfNo: '019100000' })
    await slip('2026-04', { taxNo: E1, epfNo: '019100000' })
    expect(await both(contoso, fabrikam)).toEqual(['fmffmmmmoooo', 'ommmmmmmoooo'])
  })

  it('never moves a payslip the person attached, whatever its number says', async () => {
    const contoso = await job({ startDate: '2026-01-01' })
    const fabrikam = await job({ name: 'Fabrikam Bhd', startDate: '2026-01-01' })
    await slip('2026-01', { sourceId: contoso, taxNo: E1 })
    await slip('2026-02', { sourceId: fabrikam, taxNo: E2 })
    await slip('2026-03', { sourceId: fabrikam, taxNo: E2 })
    await slip('2026-04', { sourceId: contoso, taxNo: E1 })
    await slip('2026-05', { sourceId: contoso, taxNo: 'E9300000000' })
    expect(await both(contoso, fabrikam)).toEqual(['fmmffmmmoooo', 'mffmmmmmoooo'])
  })

  it('learns nothing from a number seen on two jobs\u2019 payslips, or from a job whose payslips carry two numbers', async () => {
    const contoso = await job({ startDate: '2026-01-01' })
    const fabrikam = await job({ name: 'Fabrikam Bhd', startDate: '2026-01-01' })
    // One number on both jobs: two jobs that are really one employer. Nothing is merged.
    await slip('2026-01', { sourceId: contoso, taxNo: E1 })
    await slip('2026-01', { sourceId: fabrikam, taxNo: E1 })
    await slip('2026-02', { taxNo: E1 })
    expect(await both(contoso, fabrikam)).toEqual(['fmmmmmmmoooo', 'fmmmmmmmoooo'])
    // One job with two numbers, the other with one of its own: only the job with one number is matched.
    await db.update(documentPay).set({ employerTaxNo: E2 }).where(eq(documentPay.period, '2026-02'))
    await db.update(documentPay).set({ employerTaxNo: null }).where(eq(documentPay.period, '2026-01'))
    await slip('2026-03', { sourceId: contoso, taxNo: 'E9300000000' })
    await slip('2026-04', { sourceId: contoso, taxNo: 'E9400000000' })
    await slip('2026-05', { sourceId: fabrikam, taxNo: E2 })
    await slip('2026-06', { taxNo: 'E9300000000' })
    expect(await both(contoso, fabrikam)).toEqual(['fmffmmmmoooo', 'ffmmfmmmoooo'])
  })
})
