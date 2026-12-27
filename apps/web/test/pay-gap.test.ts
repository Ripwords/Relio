import { asc, eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { gapTakenLine, payGapLine } from '../app/utils/payslip'
import type { Db } from '../db/client'
import { documentPay, documents, incomeEvents } from '../db/schema'
import { addEvent, addSource, setSourceYear, sourcesIn, type NewSource } from '../server/services/income'
import { undoPayslipPay, usePayslipMonths } from '../server/services/payslips'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { yearView } from '../server/services/year'
import { payChanges, payGap, type PayGap } from '../shared/pay-levels'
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
/** A payslip as an AI reading left it, with no basic salary printed. `net` tells a bonus slip from the month's pay slip. */
async function slip(period: string, gross: number, net: number | null = null): Promise<void> {
  const [row] = await db.insert(documents).values({
    personId, year: Number(period.slice(0, 4)), sha256: `gap-${n++}`, mime: 'application/pdf', sizeBytes: 1, fileName: 'Payslip.pdf', kind: 'income', totalSen: net === null ? null : RM(net),
  }).returning({ id: documents.id })
  if (!row) throw new Error('no document')
  await db.insert(documentPay).values({ documentId: row.id, form: 'payslip', period, year: Number(period.slice(0, 4)), employer: 'Contoso Sdn Bhd', grossSen: RM(gross), pcbSen: RM(100), epfSen: RM(550), socsoSen: RM(30) })
}
const month = (m: number): string => `2026-${String(m).padStart(2, '0')}`
/** Commission pay, January to August: no two months in a row alike. RM\u00A041,200 in all, against RM\u00A040,000 at RM 5,000 a month. */
const COMMISSION = [4100, 6300, 3900, 7200, 5100, 4400, 6800, 3400]
const slips = async (grosses: number[]): Promise<void> => { for (const [i, gross] of grosses.entries()) await slip(month(i + 1), gross) }
/** What the Income card works out for a job, from what the server gives it. */
async function shown(sourceId: string, today = TODAY) {
  const view = await yearView(db, personId, 2026, today)
  const [source, found] = [view.sources.find(s => s.id === sourceId), view.payslips.find(p => p.sourceId === sourceId)]
  if (!source || !found) throw new Error('no job')
  return { source, over: found.over, gap: payGap(2026, found.months, source), lines: payChanges(2026, found.months, source, found.over)?.lines ?? null }
}
const seen = async (sourceId: string, today = TODAY): Promise<PayGap> => {
  const { gap } = await shown(sourceId, today)
  if (!gap) throw new Error('nothing is offered')
  return gap
}
const events = async (sourceId: string) => db.select().from(incomeEvents).where(eq(incomeEvents.sourceId, sourceId)).orderBy(asc(incomeEvents.date), asc(incomeEvents.id))
const rates = async (sourceId: string) => (await events(sourceId)).filter(e => e.kind === 'rate').map(e => [e.date, e.amountSen])

describe('a job whose pay is too irregular for pay levels', () => {
  it('shows one line with what the payslips add up to and what the typed pay gives for the same months', async () => {
    const acme = await job()
    await slips(COMMISSION)
    const { gap, lines, over } = await shown(acme)
    expect(lines).toBeNull()
    expect(gap).toEqual({
      payslipsSen: RM(41_200), recordedSen: RM(40_000), bonuses: false,
      months: COMMISSION.map((gross, i) => ({ month: i + 1, amountSen: RM(gross) })),
    })
    expect(payGapLine(gap!, over)).toBe('Payslips so far: RM\u00A041,200. Typed pay gives RM\u00A040,000 for those months.')
    // Once no more payslips are coming it is no longer "so far".
    const later = await shown(acme, '2027-02-01')
    expect(payGapLine(later.gap!, later.over)).toBe('Payslips: RM\u00A041,200. Typed pay gives RM\u00A040,000 for those months.')
    expect(gapTakenLine(gap!)).toBe('Pay for 8 months')
    expect(gapTakenLine({ ...gap!, months: [{ month: 9, amountSen: RM(7000) }] })).toBe('Pay for September')
  })

  it('says nothing within 2% of what the typed pay gives', async () => {
    const acme = await job()
    // RM 40,700 against RM\u00A040,000: RM 700 apart, and 2% is RM 800.
    await slips([4600, 5500, 4500, 5600, 4700, 5300, 4400, 6100])
    expect((await shown(acme)).gap).toBeNull()
    // One payslip more and it is RM 900 apart, with 2% at RM 900: still the same. A ringgit over is not.
    await slip(month(9), 5200)
    expect((await shown(acme, '2026-10-10')).gap).toBeNull()
    await db.update(documentPay).set({ grossSen: RM(5201) }).where(eq(documentPay.period, month(9)))
    expect((await shown(acme, '2026-10-10')).gap).toMatchObject({ payslipsSen: RM(45_901), recordedSen: RM(45_000) })
  })

  it('says nothing with fewer than three payslips, however far apart', async () => {
    const acme = await job()
    await slips([4100, 9300])
    expect((await shown(acme)).gap).toBeNull()
    await slip(month(3), 3900)
    expect((await shown(acme)).gap).toMatchObject({ payslipsSen: RM(17_300), recordedSen: RM(15_000) })
  })

  it('leaves a job with pay levels to the list of levels', async () => {
    const acme = await job()
    await slips([5000, 5000, 13_000, 5000, 5000, 5000, 6200, 6200])
    const { gap, lines } = await shown(acme)
    expect(gap).toBeNull()
    expect(lines?.filter(l => l.differs).map(l => l.key)).toEqual(['pay:7', 'bonus:3'])
  })

  it('says and writes nothing once the EA form\u2019s total is in use', async () => {
    const acme = await job()
    await slips(COMMISSION)
    const gap = await seen(acme, '2027-02-01')
    await setSourceYear(db, acme, 2026, { totalSen: RM(77_000) })
    expect((await shown(acme, '2027-02-01')).gap).toBeNull()
    const before = await events(acme)
    await expect(usePayslipMonths(db, acme, 2026, '2027-02-01', gap)).rejects.toMatchObject({ statusCode: 409 })
    expect(await events(acme)).toEqual(before)
  })

  it('says nothing while no pay is typed, since there is nothing to compare with', async () => {
    const acme = await job({ monthlySen: null })
    await slips(COMMISSION)
    const { source, gap } = await shown(acme)
    expect(source.basis).toBe('unknown')
    expect(gap).toBeNull()
  })

  it('records each payslip month as paid and leaves the other months at the typed pay', async () => {
    const acme = await job()
    await slips(COMMISSION)
    expect((await shown(acme)).source.sen).toBe(RM(60_000))
    await usePayslipMonths(db, acme, 2026, TODAY, await seen(acme))
    expect(await rates(acme)).toEqual([
      ['2024-01-01', RM(5000)], ...COMMISSION.map((gross, i) => [`${month(i + 1)}-01`, RM(gross)]), ['2026-09-01', RM(5000)],
    ])
    const after = await shown(acme)
    expect(after.gap).toBeNull()
    expect(after.lines).toBeNull()
    expect(after.source.sen).toBe(RM(41_200 + 4 * 5000))
    // The years before and after are as they were.
    expect((await sourcesIn(db, personId, 2025)).find(s => s.id === acme)?.sen).toBe(RM(60_000))
    expect((await sourcesIn(db, personId, 2027)).find(s => s.id === acme)?.sen).toBe(RM(60_000))
  })

  it('keeps the years before as they were when the only pay line starts later than the payslips', async () => {
    const acme = await job({ monthlySen: null, pay: [{ from: '2026-04-15', monthlySen: RM(5000) }], startDate: '2024-01-01' })
    await slips(COMMISSION)
    await usePayslipMonths(db, acme, 2026, TODAY, await seen(acme))
    expect(await rates(acme)).toEqual([
      ['2024-01-01', RM(5000)], ...COMMISSION.map((gross, i) => [`${month(i + 1)}-01`, RM(gross)]), ['2026-09-01', RM(5000)],
    ])
    expect((await sourcesIn(db, personId, 2025)).find(s => s.id === acme)?.sen).toBe(RM(60_000))
    expect((await shown(acme)).source.sen).toBe(RM(41_200 + 4 * 5000))
  })

  it('puts everything back exactly on Undo, and refuses once the pay was changed again', async () => {
    const acme = await job({ pay: [{ from: '2026-06-16', monthlySen: RM(6500) }], bonuses: [{ date: '2026-11-20', amountSen: RM(900) }] })
    await addEvent(db, acme, { kind: 'bonus', date: '2026-10-05', amountSen: RM(300), label: 'Spot award' })
    await slips(COMMISSION)
    const before = await events(acme)
    const done = await usePayslipMonths(db, acme, 2026, TODAY, await seen(acme))
    expect(await rates(acme)).toEqual([
      ['2024-01-01', RM(5000)], ...COMMISSION.map((gross, i) => [`${month(i + 1)}-01`, RM(gross)]), ['2026-09-01', RM(6500)],
    ])
    expect(JSON.stringify(done.before)).toBe(JSON.stringify(before.map(({ id, kind, date, amountSen, label }) => ({ id, kind, date, amountSen, label }))))
    await undoPayslipPay(db, acme, done)
    expect(JSON.stringify(await events(acme))).toBe(JSON.stringify(before))
    const again = await usePayslipMonths(db, acme, 2026, TODAY, await seen(acme))
    await addEvent(db, acme, { kind: 'bonus', date: '2026-08-08', amountSen: RM(100) })
    const changed = await events(acme)
    await expect(undoPayslipPay(db, acme, again)).rejects.toMatchObject({ statusCode: 409 })
    expect(await events(acme)).toEqual(changed)
  })

  it('refuses with 409, and writes nothing, when the payslips or the pay changed since the person looked', async () => {
    const acme = await job()
    await slips(COMMISSION)
    const gap = await seen(acme)
    const before = await events(acme)
    await db.update(documentPay).set({ grossSen: RM(4500) }).where(eq(documentPay.period, month(8)))
    await expect(usePayslipMonths(db, acme, 2026, TODAY, gap)).rejects.toMatchObject({ statusCode: 409 })
    expect(await events(acme)).toEqual(before)
    // Nor are figures taken that the payslips never gave.
    const now = await seen(acme)
    await expect(usePayslipMonths(db, acme, 2026, TODAY, { ...now, months: [{ month: 1, amountSen: RM(99_000) }] })).rejects.toMatchObject({ statusCode: 409 })
    expect(await events(acme)).toEqual(before)
    // The typed pay changed: what it gives for those months is no longer what was shown.
    await addEvent(db, acme, { kind: 'rate', date: '2026-05-01', amountSen: RM(5500) })
    await expect(usePayslipMonths(db, acme, 2026, TODAY, now)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('offers only the new month when a payslip arrives after the others were taken', async () => {
    const acme = await job()
    await slips(COMMISSION)
    await usePayslipMonths(db, acme, 2026, TODAY, await seen(acme))
    await slip(month(9), 7000)
    const gap = await seen(acme, '2026-10-10')
    expect(gap).toEqual({ payslipsSen: RM(48_200), recordedSen: RM(46_200), bonuses: false, months: [{ month: 9, amountSen: RM(7000) }] })
    await usePayslipMonths(db, acme, 2026, '2026-10-10', gap)
    expect((await rates(acme)).slice(-3)).toEqual([['2026-08-01', RM(3400)], ['2026-09-01', RM(7000)], ['2026-10-01', RM(5000)]])
    const after = await shown(acme, '2026-10-10')
    expect(after.gap).toBeNull()
    expect(after.source.sen).toBe(RM(48_200 + 3 * 5000))
  })

  it('never counts a bonus twice: one recorded in a payslip month is part of what the records give, and stays a bonus', async () => {
    const acme = await job({ bonuses: [{ date: '2026-03-20', amountSen: RM(8000) }] })
    await slips(COMMISSION)
    // March's bonus came on a payslip of its own, which is added to the month.
    await slip(month(3), 8000, 7000)
    const { gap, over, source } = await shown(acme)
    expect(source.sen).toBe(RM(68_000))
    expect(gap).toMatchObject({ payslipsSen: RM(49_200), recordedSen: RM(48_000), bonuses: true })
    expect(gap?.months.find(m => m.month === 3)).toEqual({ month: 3, amountSen: RM(3900) })
    expect(payGapLine(gap!, over)).toBe('Payslips so far: RM\u00A049,200. Typed pay and bonuses give RM\u00A048,000 for those months.')
    await usePayslipMonths(db, acme, 2026, TODAY, gap!)
    const after = await shown(acme)
    expect(after.gap).toBeNull()
    expect(after.source.sen).toBe(RM(49_200 + 4 * 5000))
    expect(after.source.events.filter(e => e.kind === 'bonus').map(e => [e.date, e.amountSen])).toEqual([['2026-03-20', RM(8000)]])
  })

  it('offers no bonus later for a month already recorded as paid, once the pay settles into a level', async () => {
    const acme = await job()
    // A bonus month between two ordinary ones gives no level yet, so the three are taken as paid.
    await slips([5000, 13_000, 5000])
    await usePayslipMonths(db, acme, 2026, '2026-04-10', await seen(acme, '2026-04-10'))
    expect((await shown(acme, '2026-04-10')).source.sen).toBe(RM(68_000))
    await slip(month(4), 5000)
    await slip(month(5), 5000)
    const later = await shown(acme, '2026-06-10')
    expect(later.gap).toBeNull()
    expect(later.lines?.filter(l => l.differs) ?? []).toEqual([])
    expect(later.source.sen).toBe(RM(68_000))
  })

  it('leaves out the part month a job starts or ends with', async () => {
    const acme = await job({ startDate: '2026-01-17' })
    await slips([2400, ...COMMISSION.slice(1)])
    const gap = await seen(acme)
    expect(gap).toMatchObject({ payslipsSen: RM(41_200 - 4100), recordedSen: RM(35_000) })
    expect(gap.months.map(m => m.month)).toEqual([2, 3, 4, 5, 6, 7, 8])
    await usePayslipMonths(db, acme, 2026, TODAY, gap)
    expect((await rates(acme)).slice(0, 2)).toEqual([['2026-01-17', RM(5000)], ['2026-02-01', RM(6300)]])
  })
})
