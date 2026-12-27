import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addedLine, apartLines, missingMonths, offerLine, payslipLine, pcbPrompt, separateLabel, unknownLine } from '../app/utils/payslip'
import type { Db } from '../db/client'
import { documentDistinct, documentLinks, documentPay, documents, sourceYears } from '../db/schema'
import { documentsIn, markDistinct, setDistinct } from '../server/services/documents'
import { addSource, setSourceYear, type NewSource } from '../server/services/income'
import { acceptPayslipTotals, payslipMonths } from '../server/services/payslips'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { yearView } from '../server/services/year'
import { payChanges } from '../shared/pay-levels'
import { pairOf } from '../shared/duplicates'
import { disagreeLine, totalsOffer } from '../shared/payslip-totals'
import { RM, emptyTables, testDb } from './db'

const TODAY = '2027-01-10'
const ALL = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12']
let db: Db
let personId: string
beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  personId = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  await savePersonYear(db, personId, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
})

const job = async (input: Partial<Omit<NewSource, 'personId' | 'kind'>> = {}): Promise<string> =>
  (await addSource(db, { personId, kind: 'job', name: 'Acme', startDate: '2024-01-01', monthlySen: RM(7000), ...input })).id

let n = 0
interface Slip { form?: 'payslip' | 'EA' | 'other', sourceId?: string, readAt?: string, year?: number, binned?: boolean, pcb?: number | null, epf?: number | null, socso?: number | null, gross?: number | null, net?: number | null }
/** A pay document as an AI reading left it, for one month. */
async function slip(period: string | null, { form = 'payslip', sourceId, readAt, year = 2026, binned = false, pcb = 317.5, epf = 770, socso = 41.65, gross = 7000, net = null }: Slip = {}): Promise<string> {
  const sen = (amount: number | null): number | null => amount === null ? null : RM(amount)
  const [row] = await db.insert(documents).values({
    personId, year, sha256: `hash-${n++}`, mime: 'application/pdf', sizeBytes: 1, fileName: 'Payslip.pdf', kind: 'income', binnedAt: binned ? new Date() : null, totalSen: sen(net),
  }).returning({ id: documents.id })
  if (!row) throw new Error('no document')
  await db.insert(documentPay).values({
    documentId: row.id, form, period, year: 2026, employer: 'Acme Sdn Bhd', grossSen: sen(gross), pcbSen: sen(pcb), epfSen: sen(epf), socsoSen: sen(socso),
    ...(readAt ? { readAt: new Date(readAt) } : {}),
  })
  if (sourceId) await db.insert(documentLinks).values({ documentId: row.id, sourceId })
  return row.id
}
const months = async (today = TODAY) => payslipMonths(db, personId, 2026, today)
const states = (of: { months: { state: string }[] } | undefined): string => (of?.months ?? []).map(m => m.state[0]).join('')

describe('the payslips kept for a job, month by month', () => {
  it('fills the months of the payslips attached to the job, and adds up what was taken', async () => {
    const acme = await job()
    for (const month of ['01', '02', '03', '04', '06', '07', '08', '10', '11']) await slip(`2026-${month}`, { sourceId: acme })
    const [found, ...rest] = await months()
    expect(rest).toEqual([])
    expect(found).toMatchObject({ sourceId: acme, found: 9, expected: 12, pcbSen: RM(2857.5), epfSen: RM(6930), socsoSen: RM(374.85) })
    expect(states(found)).toBe('ffffmfffmffm')
    expect(payslipLine(found!)).toBe('9 of 12 payslips · tax RM\u00A02,857.50 · EPF RM\u00A06,930 · SOCSO RM\u00A0374.85')
    expect(missingMonths(found!)).toBe('Missing: May, September, December')
  })

  it('keeps the gross pay of each month, for comparing with the pay recorded, each job with its own', async () => {
    const acme = await job({ monthlySen: RM(9500) })
    const weekends = await job({ name: 'Weekends', startDate: '2026-01-01', monthlySen: RM(1000) })
    for (const month of ['07', '08', '09']) await slip(`2026-${month}`, { sourceId: acme })
    await slip('2026-10', { sourceId: acme, gross: null })
    for (const month of ['08', '09']) await slip(`2026-${month}`, { sourceId: weekends, gross: 1000 })
    const view = await yearView(db, personId, 2026, TODAY)
    const [main, side] = view.payslips
    expect(main?.months.map(m => m.grossSen)).toEqual([null, null, null, null, null, null, RM(7000), RM(7000), RM(7000), null, null, null])
    const sourceOf = (id: string) => view.sources.find(s => s.id === id)!
    expect(payChanges(2026, main!.months, sourceOf(acme), main!.over)?.lines).toEqual([{ key: 'pay:7', kind: 'pay', month: 7, amountSen: RM(7000), date: '2026-07-01', differs: true, replaces: [RM(9500)] }])
    expect(payChanges(2026, side!.months, sourceOf(weekends), side!.over)).toBeNull()
  })

  it('gives an unattached payslip to the only job the person had that month', async () => {
    const acme = await job()
    await slip('2026-03')
    const [found] = await months()
    expect(found).toMatchObject({ sourceId: acme, found: 1 })
    expect(states(found)).toBe('mmfmmmmmmmmm')
  })

  it('does not guess between two jobs held in the same month', async () => {
    const acme = await job()
    const weekends = await job({ name: 'Weekends', startDate: '2026-06-01' })
    await slip('2026-03')
    await slip('2026-07')
    await slip('2026-08', { sourceId: weekends })
    const all = await months()
    expect(all.map(j => [j.sourceId, j.found])).toEqual([[acme, 1], [weekends, 1]])
    // March had one job. July had two, so its payslip is nobody's until it is attached.
    expect(states(all[0])).toBe('mmfmmmmmmmmm')
    expect(states(all[1])).toBe('ooooommfmmmm')
  })

  it('expects nothing before a job starts or after it ends', async () => {
    const acme = await job({ startDate: '2026-04-15', endDate: '2026-10-03' })
    await slip('2026-04', { sourceId: acme })
    await slip('2026-05', { sourceId: acme })
    const [found] = await months()
    expect(states(found)).toBe('oooffmmmmmoo')
    expect(found).toMatchObject({ found: 2, expected: 7 })
    expect(missingMonths(found!)).toBe('Missing: June, July, August, September, October')
  })

  it('does not call this month or a later one missing, while the year is still running', async () => {
    const acme = await job()
    await slip('2026-01', { sourceId: acme })
    const [found] = await months('2026-04-20')
    expect(states(found)).toBe('fmmooooooooo')
    expect(found).toMatchObject({ found: 1, expected: 3 })
    // A payslip that is already here counts, whatever the date.
    await slip('2026-04', { sourceId: acme })
    expect(states((await months('2026-04-20'))[0])).toBe('fmmfoooooooo')
  })

  it('counts a payslip once when it is kept twice with the same figures', async () => {
    const acme = await job()
    const first = await slip('2026-02', { sourceId: acme, readAt: '2026-03-01T00:00:00Z' })
    const second = await slip('2026-02', { sourceId: acme, readAt: '2026-03-05T00:00:00Z' })
    await slip('2026-01', { sourceId: acme, readAt: '2026-03-09T00:00:00Z', pcb: 300 })
    const [found] = await months()
    expect(found).toMatchObject({ found: 2, pcbSen: RM(617.5), epfSen: RM(1540), socsoSen: RM(83.3) })
    // The one read last is the one a month opens.
    expect(found?.months[1]).toEqual({ state: 'found', documentIds: [second], slips: 1, grossSen: RM(7000), basicSen: null, unclear: [], apart: [] })
    expect(first).not.toBe(second)
    expect(addedLine(found!)).toBeNull()
  })

  it('adds a bonus paid on its own payslip to the month, whichever was read last', async () => {
    for (const bonusReadAt of ['2027-01-02T00:00:00Z', '2027-01-08T00:00:00Z']) {
      await emptyTables(db)
      personId = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
      const acme = await job()
      for (const month of ALL.slice(0, 11)) await slip(`2026-${month}`, { sourceId: acme })
      const pay = await slip('2026-12', { sourceId: acme, readAt: '2027-01-05T00:00:00Z', pcb: 300 })
      const bonus = await slip('2026-12', { sourceId: acme, readAt: bonusReadAt, gross: 20_000, pcb: 3000, epf: 2200, socso: 0 })
      const [found] = await months()
      // 11 × 317.50 + 300 + 3,000, and so on: neither payslip is dropped.
      expect(found).toMatchObject({ found: 12, expected: 12, complete: true, pcbSen: RM(6792.5), epfSen: RM(11_440), socsoSen: RM(499.8), lacking: { pcbSen: [], epfSen: [], socsoSen: [] } })
      expect(found?.months[11]).toMatchObject({ state: 'found', slips: 2, grossSen: RM(27_000) })
      expect([...found!.months[11]!.documentIds].sort()).toEqual([pay, bonus].sort())
      expect(addedLine(found!)).toBe('December: 2 payslips added together.')
      // The cells, the line under them and the offer all say the same.
      expect(payslipLine(found!)).toBe('12 of 12 payslips · tax RM\u00A06,792.50 · EPF RM\u00A011,440 · SOCSO RM\u00A0499.80')
      const offer = totalsOffer(found!, { pcbSen: null, epfSen: null, socsoSen: null }, false)
      expect(offer).toMatchObject({ state: 'use', write: { pcbSen: RM(6792.5), epfSen: RM(11_440), socsoSen: RM(499.8) } })
      await acceptPayslipTotals(db, acme, 2026, TODAY, { pcbSen: RM(6792.5), epfSen: RM(11_440), socsoSen: RM(499.8) })
      expect((await yearView(db, personId, 2026, TODAY)).pcbSen).toBe(RM(6792.5))
    }
  })

  it('counts neither of two payslips that look like two readings of one, and names the month', async () => {
    const acme = await job()
    for (const month of ALL.slice(0, 11)) await slip(`2026-${month}`, { sourceId: acme })
    // The same pay, and one reading has a figure the other lacks.
    const first = await slip('2026-12', { sourceId: acme, readAt: '2027-01-02T00:00:00Z', pcb: null })
    const second = await slip('2026-12', { sourceId: acme, readAt: '2027-01-05T00:00:00Z' })
    const [found] = await months()
    expect(found).toMatchObject({ found: 11, expected: 12, over: true, complete: false, pcbSen: RM(3492.5), epfSen: RM(8470), socsoSen: RM(458.15) })
    expect(found?.months[11]).toEqual({ state: 'disagree', documentIds: [second, first], slips: 2, grossSen: null, basicSen: null, unclear: [pairOf(first, second)], apart: [] })
    expect(states(found)).toBe('fffffffffffd')
    expect(missingMonths(found!)).toBeNull()
    expect(payslipLine(found!)).toBe('11 of 12 payslips · tax RM\u00A03,492.50 · EPF RM\u00A08,470 · SOCSO RM\u00A0458.15')
    expect(disagreeLine(found!.months)).toBe('December has two payslips that disagree. Open them to check.')
    expect(totalsOffer(found!, { pcbSen: null, epfSen: null, socsoSen: null }, false)).toEqual({ state: 'incomplete' })
    await expect(acceptPayslipTotals(db, acme, 2026, TODAY, { pcbSen: RM(3810), epfSen: RM(9240), socsoSen: RM(499.8) }))
      .rejects.toMatchObject({ statusCode: 422, statusMessage: 'December has two payslips that disagree. Open them to check.' })
    expect(await db.select().from(sourceYears)).toEqual([])
    // The same pay with different deductions is no clearer, and neither is a payslip whose pay was not read.
    await db.update(documentPay).set({ pcbSen: RM(999) }).where(eq(documentPay.documentId, first))
    expect((await months())[0]?.months[11]?.state).toBe('disagree')
    await db.update(documentPay).set({ grossSen: null }).where(eq(documentPay.documentId, first))
    expect((await months())[0]?.months[11]?.state).toBe('disagree')
  })

  it('adds two payslips with the same pay once the person has said they are different, or when what was paid out differs', async () => {
    const acme = await job()
    // Paid twice a month: the same pay, with different amounts taken off.
    const first = await slip('2026-03', { sourceId: acme, gross: 3500, pcb: 100, epf: 385, socso: 20 })
    const second = await slip('2026-03', { sourceId: acme, gross: 3500, pcb: 217.5, epf: 385, socso: 21.65 })
    expect((await months())[0]?.months[2]?.state).toBe('disagree')
    await markDistinct(db, first, second)
    expect((await months())[0]).toMatchObject({ found: 1, pcbSen: RM(317.5), epfSen: RM(770), socsoSen: RM(41.65) })
    expect((await months())[0]?.months[2]).toMatchObject({ state: 'found', slips: 2, grossSen: RM(7000) })
    // Said to be different, even two with the same figures throughout are two payslips.
    const [third, fourth] = [await slip('2026-04', { sourceId: acme, gross: 3500 }), await slip('2026-04', { sourceId: acme, gross: 3500 })]
    expect((await months())[0]?.months[3]).toMatchObject({ state: 'found', slips: 1, grossSen: RM(3500) })
    await markDistinct(db, fourth, third)
    expect((await months())[0]?.months[3]).toMatchObject({ state: 'found', slips: 2, grossSen: RM(7000) })
    // What was paid out differs, so they cannot be one payslip, as Records also sees it.
    await slip('2026-05', { sourceId: acme, gross: 3500, pcb: 100, net: 3000 })
    await slip('2026-05', { sourceId: acme, gross: 3500, pcb: 217.5, net: 2900 })
    expect((await months())[0]?.months[4]).toMatchObject({ state: 'found', slips: 2, grossSen: RM(7000) })
  })

  it('withholds a month whose two payslips show the same pay, tax, EPF and SOCSO and a different amount paid out: one payslip read twice', async () => {
    const acme = await job()
    for (const month of ALL.slice(0, 11)) await slip(`2026-${month}`, { sourceId: acme })
    // The PDF and a photo of it. One reading took the pay itself as the amount paid out.
    const pdf = await slip('2026-12', { sourceId: acme, readAt: '2027-01-02T00:00:00Z', net: 5870.85 })
    const photo = await slip('2026-12', { sourceId: acme, readAt: '2027-01-05T00:00:00Z', net: 7000 })
    const [found] = await months()
    // Added as two, December's tax, EPF and SOCSO would count twice.
    expect(found).toMatchObject({ found: 11, complete: false, pcbSen: RM(3492.5), epfSen: RM(8470), socsoSen: RM(458.15) })
    expect(found?.months[11]).toMatchObject({ state: 'disagree', documentIds: [photo, pdf], slips: 2 })
    expect(disagreeLine(found!.months)).toBe('December has two payslips that disagree. Open them to check.')
    expect(totalsOffer(found!, { pcbSen: null, epfSen: null, socsoSen: null }, false)).toEqual({ state: 'incomplete' })
    // Records asks about them, so the copy can go to the bin there.
    expect((await documentsIn(db, personId, 2026)).filter(d => d.duplicateOf.length).map(d => d.id).sort()).toEqual([pdf, photo].sort())
    // A real second payslip is still one press away.
    await markDistinct(db, pdf, photo)
    expect((await months())[0]?.months[11]).toMatchObject({ state: 'found', slips: 2, grossSen: RM(14_000) })
  })

  it('lets three payslips of one month be called separate in one step, and puts back exactly that when it is undone', async () => {
    const acme = await job()
    const pairs = (of: { a: string, b: string }[]) => of.map(({ a, b }) => `${a} ${b}`).sort()
    // Pay in three parts: the same pay each time, with different tax taken.
    const [one, two, three] = [
      await slip('2026-03', { sourceId: acme, readAt: '2026-04-01T00:00:00Z', gross: 2000, pcb: 50, epf: 220, socso: 10 }),
      await slip('2026-03', { sourceId: acme, readAt: '2026-04-02T00:00:00Z', gross: 2000, pcb: 80, epf: 220, socso: 10 }),
      await slip('2026-03', { sourceId: acme, readAt: '2026-04-03T00:00:00Z', gross: 2000, pcb: 120, epf: 220, socso: 10 }),
    ]
    const march = async () => (await months())[0]!.months[2]!
    const before = await march()
    expect(before).toMatchObject({ state: 'disagree', slips: 3, documentIds: [three, two, one], apart: [] })
    expect(pairs(before.unclear)).toEqual(pairs([pairOf(one, two), pairOf(one, three), pairOf(two, three)]))
    expect(disagreeLine((await months())[0]!.months)).toBe('March has three payslips that disagree. Open them to check.')
    expect(separateLabel(before.slips)).toBe('They are separate payslips')
    expect(separateLabel(2)).toBe('They are two payslips')

    await setDistinct(db, before.unclear, true)
    const after = await march()
    expect(after).toMatchObject({ state: 'found', slips: 3, grossSen: RM(6000), unclear: [] })
    expect(pairs(after.apart)).toEqual(pairs(before.unclear))
    expect((await months())[0]).toMatchObject({ pcbSen: RM(250), epfSen: RM(660), socsoSen: RM(30) })
    // The card keeps saying so, with what Undo forgets, for as long as it holds.
    // The press that did it can be taken back whole. Without it, as after a reload, each pair is named and undone on its own.
    expect(apartLines((await months())[0]!, after.apart)).toEqual([{ month: 3, text: 'March: counted as 3 separate payslips, because you said so.', pairs: after.apart, open: [] }])
    const each = apartLines((await months())[0]!)
    expect(each.map(l => l.text)).toEqual([
      'March: payslips 1 and 2 are counted as separate, because you said so.',
      'March: payslips 1 and 3 are counted as separate, because you said so.',
      'March: payslips 2 and 3 are counted as separate, because you said so.',
    ])
    expect(each.map(l => l.pairs)).toEqual([[pairOf(three, two)], [pairOf(three, one)], [pairOf(two, one)]])
    expect(each[1]?.open).toEqual([{ label: 'Open payslip 1', id: three }, { label: 'Open payslip 3', id: one }])

    await setDistinct(db, after.apart, false)
    expect(await march()).toEqual(before)
    expect(await db.select().from(documentDistinct)).toEqual([])
    expect(apartLines((await months())[0]!)).toEqual([])
  })

  it('counts an exact copy once among payslips called separate, and leaves alone what was said about other pairs', async () => {
    const acme = await job()
    const part = { sourceId: acme, gross: 3500, epf: 385, socso: 20 }
    const [first, copy, second] = [await slip('2026-03', { ...part, pcb: 100, readAt: '2026-04-01T00:00:00Z' }), await slip('2026-03', { ...part, pcb: 100, readAt: '2026-04-02T00:00:00Z' }), await slip('2026-03', { ...part, pcb: 217.5, readAt: '2026-04-03T00:00:00Z' })]
    // Said earlier in Records about another month's pair.
    const [april, other] = [await slip('2026-04', { ...part, pcb: 100 }), await slip('2026-04', { ...part, pcb: 217.5 })]
    await markDistinct(db, april, other)
    const march = async () => (await months())[0]!.months[2]!
    const { unclear } = await march()
    expect(unclear).toHaveLength(2)
    await setDistinct(db, unclear, true)
    // The two halves are added. The copy of the first half is still one payslip kept twice.
    expect(await march()).toMatchObject({ state: 'found', slips: 2, grossSen: RM(7000) })
    expect((await march()).documentIds.sort()).toEqual([copy, second].sort())
    expect((await months())[0]).toMatchObject({ pcbSen: RM(635), epfSen: RM(1540) })
    expect(apartLines((await months())[0]!).map(l => l.month)).toEqual([3, 3, 4])
    expect(apartLines((await months())[0]!).at(-1)).toEqual({
      month: 4, text: 'April: counted as 2 separate payslips, because you said so.', pairs: [pairOf(april, other)],
      open: (await months())[0]!.months[3]!.documentIds.map((id, i) => ({ label: `Open payslip ${i + 1}`, id })),
    })
    await setDistinct(db, (await march()).apart, false)
    expect((await march()).state).toBe('disagree')
    expect(await db.select().from(documentDistinct)).toEqual([pairOf(april, other)])
    expect(first).not.toBe(copy)
  })

  it('says which pairs a press newly called separate, so its Undo leaves alone what was said earlier in Records', async () => {
    const acme = await job()
    const part = { sourceId: acme, gross: 2000, epf: 220, socso: 10 }
    const [one, two, three] = [await slip('2026-03', { ...part, pcb: 50, readAt: '2026-04-01T00:00:00Z' }), await slip('2026-03', { ...part, pcb: 80, readAt: '2026-04-02T00:00:00Z' }), await slip('2026-03', { ...part, pcb: 120, readAt: '2026-04-03T00:00:00Z' })]
    const names = (of: readonly { a: string, b: string }[]) => of.map(({ a, b }) => `${a} ${b}`).sort()
    const march = async () => (await months())[0]!.months[2]!
    // In Records, earlier: the first two are different.
    await markDistinct(db, one, two)
    expect((await march()).state).toBe('disagree')
    // The card's press names every pair of the month. Only the two it adds are its own.
    const created = await setDistinct(db, [pairOf(one, two), pairOf(one, three), pairOf(two, three)], true)
    expect(names(created)).toEqual(names([pairOf(one, three), pairOf(two, three)]))
    expect((await march()).state).toBe('found')
    // Pressed again, it adds nothing, so there is nothing of its own to undo.
    expect(await setDistinct(db, [pairOf(one, three)], true)).toEqual([])
    // The line for that press undoes those two. What was said in Records has a line of its own.
    const lines = apartLines((await months())[0]!, created)
    expect(lines.map(l => names(l.pairs))).toEqual([names(created), names([pairOf(one, two)])])
    expect(lines[1]?.text).toBe('March: payslips 2 and 3 are counted as separate, because you said so.')
    expect(await setDistinct(db, created, false)).toEqual([])
    expect(await db.select().from(documentDistinct)).toEqual([pairOf(one, two)])
    expect((await march()).state).toBe('disagree')
    // A press whose pairs no longer all hold is not offered whole.
    expect(apartLines((await months())[0]!, created)).toEqual([])
  })

  it('refuses to call a document separate from itself, or from another person\u2019s', async () => {
    const acme = await job()
    const mine = await slip('2026-03', { sourceId: acme })
    const spouse = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1988-01-01', gender: 'male' })).id
    const [theirs] = await db.insert(documents).values({ personId: spouse, year: 2026, sha256: 'theirs', mime: 'application/pdf', sizeBytes: 1, fileName: 'Payslip.pdf', kind: 'income' }).returning({ id: documents.id })
    await expect(setDistinct(db, [{ a: mine, b: mine }], true)).rejects.toMatchObject({ statusCode: 422 })
    await expect(setDistinct(db, [pairOf(mine, theirs!.id)], true)).rejects.toThrow(/someone else/)
    expect(await db.select().from(documentDistinct)).toEqual([])
  })

  it('never adds together two payslips that Records calls a possible duplicate, and never calls two that it adds a duplicate', async () => {
    const acme = await job()
    const pairs: [string, Slip, Slip, string][] = [
      ['2026-01', {}, {}, 'once'], ['2026-02', {}, { gross: 20_000, pcb: 3000 }, 'added'], ['2026-03', {}, { pcb: null }, 'disagree'],
      ['2026-04', { net: 5870.85 }, { net: 5870.85, epf: 700 }, 'disagree'], ['2026-05', { net: 5870.85 }, { net: 5000, epf: 700 }, 'added'],
      ['2026-06', { gross: null }, { pcb: 100 }, 'disagree'],
      // One payslip read twice, where one reading took another amount as what was paid out: every pay figure is the same.
      ['2026-07', { net: 5870.85 }, { net: 5000 }, 'disagree'], ['2026-08', { net: 5870.85, socso: null }, { net: 7000, socso: null }, 'disagree'],
    ]
    const ids: string[][] = []
    for (const [period, a, b] of pairs) ids.push([await slip(period, { sourceId: acme, ...a }), await slip(period, { sourceId: acme, ...b })])
    const flagged = new Map((await documentsIn(db, personId, 2026)).map(d => [d.id, d.duplicateOf.length > 0]))
    const [found] = await months()
    const seen = pairs.map(([, , , ], i) => {
      const month = found!.months[i]!
      return month.state === 'disagree' ? 'disagree' : month.slips === 2 ? 'added' : 'once'
    })
    expect(seen).toEqual(pairs.map(([, , , expected]) => expected))
    // Added together: Records does not ask which copy to keep. Counted once or in doubt: it does, so the person can settle it there.
    expect(ids.map(([a]) => flagged.get(a!))).toEqual(seen.map(outcome => outcome !== 'added'))
  })

  it('leaves a figure out of the totals when a month does not show it, and says which month', async () => {
    const acme = await job()
    for (const month of ALL.slice(0, 11)) await slip(`2026-${month}`, { sourceId: acme })
    const december = await slip('2026-12', { sourceId: acme, pcb: null })
    const [found] = await months()
    // Adding December as nothing would offer 11 months of tax as the year's.
    expect(found).toMatchObject({ found: 12, complete: true, pcbSen: null, epfSen: RM(9240), socsoSen: RM(499.8), lacking: { pcbSen: [12], epfSen: [], socsoSen: [] } })
    expect(payslipLine(found!)).toBe('12 of 12 payslips · EPF RM\u00A09,240 · SOCSO RM\u00A0499.80')
    expect(unknownLine(found!)).toBe('Tax is missing on December\u2019s payslip, so it is left out.')
    await setSourceYear(db, acme, 2026, { pcbSen: RM(3000) })
    const stored = (await yearView(db, personId, 2026, TODAY)).sources[0]!.figures
    expect(totalsOffer(found!, stored, false)).toEqual({ state: 'use', write: { epfSen: RM(9240), socsoSen: RM(499.8) }, previous: { epfSen: null, socsoSen: null } })
    await expect(acceptPayslipTotals(db, acme, 2026, TODAY, { pcbSen: RM(3492.5), epfSen: RM(9240), socsoSen: RM(499.8) })).rejects.toMatchObject({ statusCode: 409 })
    await acceptPayslipTotals(db, acme, 2026, TODAY, { epfSen: RM(9240), socsoSen: RM(499.8) })
    // The tax typed by hand is untouched.
    expect((await yearView(db, personId, 2026, TODAY)).sources[0]?.figures).toEqual({ totalSen: null, pcbSen: RM(3000), epfSen: RM(9240), socsoSen: RM(499.8) })

    // A printed zero is a figure: pay below the threshold has no tax taken, and the year's tax is still known.
    await db.update(documentPay).set({ pcbSen: 0 }).where(eq(documentPay.documentId, december))
    expect((await months())[0]).toMatchObject({ pcbSen: RM(3492.5), lacking: { pcbSen: [], epfSen: [], socsoSen: [] } })
    expect(unknownLine((await months())[0]!)).toBeNull()
  })

  it('says which months lack a figure, each figure by itself, and when no payslip shows one', async () => {
    const acme = await job()
    await slip('2026-01', { sourceId: acme, socso: null })
    await slip('2026-02', { sourceId: acme, epf: null, socso: null })
    await slip('2026-03', { sourceId: acme, pcb: null, socso: null })
    await slip('2026-04', { sourceId: acme, pcb: null, socso: null })
    const [found] = await months()
    expect(found).toMatchObject({ pcbSen: null, epfSen: null, socsoSen: null, lacking: { pcbSen: [3, 4], epfSen: [2], socsoSen: [1, 2, 3, 4] } })
    expect(unknownLine(found!)).toBe('Tax is missing on the payslips for March and April, so it is left out. EPF is missing on February\u2019s payslip, so it is left out. No payslip showed SOCSO, so that figure is left as it is.')
    for (const month of ['05', '06', '07']) await slip(`2026-${month}`, { sourceId: acme, pcb: null })
    expect(unknownLine((await months())[0]!)).toContain('Tax is missing on 5 payslips, so it is left out.')
  })

  it('leaves out EA forms, other statements, payslips for another year, and what is in the bin', async () => {
    const acme = await job()
    await slip(null, { form: 'EA', sourceId: acme })
    await slip('2026-02', { form: 'other', sourceId: acme })
    await slip('2025-12', { sourceId: acme })
    await slip('2026-05', { sourceId: acme, binned: true })
    await slip(null, { sourceId: acme })
    const [found] = await months()
    expect(found).toMatchObject({ sourceId: acme, found: 0, expected: 12, pcbSen: null, epfSen: null, socsoSen: null })
    expect(states(found)).toBe('mmmmmmmmmmmm')
  })

  it('opens a payslip from its month only when it is filed under the year on screen', async () => {
    const acme = await job()
    const here = await slip('2026-01', { sourceId: acme })
    await slip('2026-02', { sourceId: acme, year: 2027 })
    const [found] = await months()
    expect(found?.months.slice(0, 2)).toEqual([{ state: 'found', documentIds: [here], slips: 1, grossSen: RM(7000), basicSen: null, unclear: [], apart: [] }, { state: 'found', documentIds: [], slips: 1, grossSen: RM(7000), basicSen: null, unclear: [], apart: [] }])
  })

  it('has nothing for side work, a job in another year, or someone else', async () => {
    await addSource(db, { personId, kind: 'side', name: 'Freelance', isRegular: true, startDate: '2026-01-01' })
    await job({ name: 'Old', startDate: '2020-01-01', endDate: '2025-12-31' })
    await job({ name: 'Next', startDate: '2027-01-01' })
    await slip('2026-03')
    expect(await months()).toEqual([])
  })

  it('is on the year view, and changes no figure, estimate or yearly total', async () => {
    const before = await yearView(db, personId, 2026, TODAY)
    const acme = await job()
    const bare = await yearView(db, personId, 2026, TODAY)
    for (const month of ['01', '02', '03']) await slip(`2026-${month}`, { sourceId: acme })
    const after = await yearView(db, personId, 2026, TODAY)
    expect(before.payslips).toEqual([])
    expect(after.payslips).toEqual(await months())
    expect(after.payslips[0]).toMatchObject({ found: 3, pcbSen: RM(952.5) })
    // The three payslips are three more documents kept, which is a count and no figure.
    expect(after.documentCount).toBe(bare.documentCount + 3)
    expect({ ...after, payslips: null, documentCount: 0 }).toEqual({ ...bare, payslips: null, documentCount: 0 })
    expect(after.pcbSen).toBeNull()
    expect(after.sources[0]?.figures).toEqual({ totalSen: null, pcbSen: null, epfSen: null, socsoSen: null })
    expect(await db.select().from(sourceYears)).toEqual([])
  })
})

describe('the payslips of a job in words', () => {
  const none = { sourceId: 's', found: 2, expected: 2, over: true, complete: true, pcbSen: null, epfSen: RM(1540), socsoSen: null, months: [], lacking: { pcbSen: [1, 2], epfSen: [], socsoSen: [1, 2] } }
  it('leaves out a figure that no payslip had, and says nothing is missing when nothing is', () => {
    expect(payslipLine(none)).toBe('2 of 2 payslips · EPF RM\u00A01,540')
    expect(missingMonths(none)).toBeNull()
    expect(payslipLine({ ...none, found: 1, expected: 1, epfSen: null })).toBe('1 of 1 payslip')
  })
})

/** One payslip a month: RM 317.50 tax, RM 770 EPF and RM 41.65 SOCSO each. */
const slips = async (sourceId: string, months: string[] = ALL): Promise<void> => { for (const month of months) await slip(`2026-${month}`, { sourceId }) }
const YEAR = { pcbSen: RM(3810), epfSen: RM(9240), socsoSen: RM(499.8) }
const view = (today = TODAY) => yearView(db, personId, 2026, today)
const figuresOf = async () => (await view()).sources[0]?.figures
const accept = (sourceId: string, figures: object = YEAR, today = TODAY) => acceptPayslipTotals(db, sourceId, 2026, today, figures)

describe('using the payslip totals for the year', () => {
  it('is not offered while a month is missing, and changes nothing', async () => {
    const acme = await job()
    await slips(acme, ALL.filter(m => m !== '05' && m !== '09'))
    const before = await view()
    expect(before.payslips[0]).toMatchObject({ found: 10, expected: 12, over: true, complete: false })
    await expect(accept(acme, { pcbSen: RM(3175), epfSen: RM(7700), socsoSen: RM(416.5) })).rejects.toMatchObject({ statusCode: 422 })
    const after = await view()
    expect([after.pcbSen, after.balance]).toEqual([null, null])
    expect(after.missingPcb.map(s => s.id)).toEqual([acme])
    expect(after.suggested.map(s => s.code)).toEqual(['EPF_CONTRIBUTION', 'SOCSO_EIS'])
    expect(await db.select().from(sourceYears)).toEqual([])
  })

  it('is not offered before the year is over, even with a payslip for every month so far', async () => {
    const acme = await job()
    await slips(acme, ALL.slice(0, 11))
    const [running] = await months('2026-12-20')
    expect(running).toMatchObject({ found: 11, expected: 11, over: false, complete: false })
    expect(missingMonths(running!)).toBeNull()
    await expect(accept(acme, { pcbSen: RM(3492.5), epfSen: RM(8470), socsoSen: RM(458.15) }, '2026-12-20')).rejects.toMatchObject({ statusCode: 422 })
    // Even the December payslip, read early, does not make a running year the year's figure.
    await slip('2026-12', { sourceId: acme })
    expect((await months('2026-12-31'))[0]).toMatchObject({ found: 12, over: false, complete: false })
    expect((await months('2027-01-01'))[0]).toMatchObject({ found: 12, over: true, complete: true })
  })

  it('is offered during the year for a job that has ended, once each of its months is read', async () => {
    const acme = await job({ startDate: '2026-02-10', endDate: '2026-04-30' })
    await slips(acme, ['02', '03'])
    expect((await months('2026-06-01'))[0]).toMatchObject({ over: true, complete: false })
    await slip('2026-04', { sourceId: acme })
    expect((await months('2026-06-01'))[0]).toMatchObject({ found: 3, expected: 3, over: true, complete: true })
    // Not on its last day, when the last payslip may not be the final one.
    expect((await months('2026-04-30'))[0]).toMatchObject({ over: false, complete: false })
  })

  it('writes tax, EPF and SOCSO when accepted, so the estimated EPF and SOCSO drop out', async () => {
    const acme = await job()
    await slips(acme)
    const before = await view()
    expect(before.payslips[0]).toMatchObject({ complete: true, ...YEAR })
    expect(await accept(acme)).toEqual({ previous: { pcbSen: null, epfSen: null, socsoSen: null } })
    const after = await view()
    expect(after.sources[0]?.figures).toEqual({ totalSen: null, ...YEAR })
    expect(after.pcbSen).toBe(RM(3810))
    expect(after.missingPcb).toEqual([])
    expect(after.suggested).toEqual([])
    expect(after.balance).toEqual({ lowSen: after.confirmed.taxSen - RM(3810), highSen: after.confirmed.taxSen - RM(3810) })
    expect(after.confirmed.reliefSen).toBeGreaterThan(before.confirmed.reliefSen)
  })

  it('never claims the EA form has arrived: pay stays an estimate and the EA form is still asked for', async () => {
    const acme = await job()
    await slips(acme)
    const before = await view()
    await accept(acme)
    const after = await view()
    expect(after.sources[0]).toMatchObject({ basis: 'estimate', sen: before.sources[0]?.sen })
    expect(after.confirmed.incomeSen).toBe(before.confirmed.incomeSen)
    expect(after.missingEa.map(s => s.id)).toEqual([acme])
    expect(after.next).toMatchObject({ kind: 'eaMissing', sourceId: acme })
  })

  it('counts a month once when the same payslip is kept twice', async () => {
    const acme = await job()
    await slips(acme)
    await slip('2026-06', { sourceId: acme, readAt: '2020-01-01T00:00:00Z' })
    expect((await months())[0]).toMatchObject({ found: 12, complete: true, ...YEAR })
    await accept(acme)
    expect(await figuresOf()).toMatchObject(YEAR)
  })

  it('gives back exactly what was there before, for Undo: nothing, or the figures typed by hand', async () => {
    const acme = await job()
    await slips(acme)
    const first = await accept(acme)
    await setSourceYear(db, acme, 2026, first.previous)
    expect(await figuresOf()).toEqual({ totalSen: null, pcbSen: null, epfSen: null, socsoSen: null })
    expect((await view()).suggested).toHaveLength(2)

    await setSourceYear(db, acme, 2026, { pcbSen: RM(3000), socsoSen: RM(499.8) })
    const second = await accept(acme, { pcbSen: RM(3810), epfSen: RM(9240) })
    expect(second).toEqual({ previous: { pcbSen: RM(3000), epfSen: null } })
    expect(await figuresOf()).toEqual({ totalSen: null, ...YEAR })
    await setSourceYear(db, acme, 2026, second.previous)
    expect(await figuresOf()).toEqual({ totalSen: null, pcbSen: RM(3000), epfSen: null, socsoSen: RM(499.8) })
  })

  it('refuses figures that are no longer what the payslips add up to', async () => {
    const acme = await job()
    await slips(acme)
    await expect(accept(acme, { ...YEAR, pcbSen: RM(3800) })).rejects.toMatchObject({ statusCode: 409 })
    expect(await db.select().from(sourceYears)).toEqual([])
  })

  it('leaves alone a figure no payslip showed', async () => {
    const acme = await job()
    for (const month of ALL) await slip(`2026-${month}`, { sourceId: acme, socso: null })
    expect(await accept(acme, { pcbSen: RM(3810), epfSen: RM(9240) })).toEqual({ previous: { pcbSen: null, epfSen: null } })
    const after = await view()
    expect(after.sources[0]?.figures).toEqual({ totalSen: null, pcbSen: RM(3810), epfSen: RM(9240), socsoSen: null })
    expect(after.suggested.map(s => s.code)).toEqual(['SOCSO_EIS'])
  })

  it('fills only the gaps once the EA form is entered, and never replaces its figures', async () => {
    const acme = await job()
    await slips(acme)
    await setSourceYear(db, acme, 2026, { totalSen: RM(84_000), pcbSen: RM(3700) })
    expect(await accept(acme, { epfSen: RM(9240), socsoSen: RM(499.8) })).toEqual({ previous: { epfSen: null, socsoSen: null } })
    expect(await figuresOf()).toEqual({ totalSen: RM(84_000), pcbSen: RM(3700), epfSen: RM(9240), socsoSen: RM(499.8) })
    await expect(accept(acme, { pcbSen: RM(3810) })).rejects.toMatchObject({ statusCode: 422 })
  })

  it('refuses side income, a job with no payslips, and an income that is gone', async () => {
    const side = (await addSource(db, { personId, kind: 'side', name: 'Freelance', isRegular: true, startDate: '2026-01-01' })).id
    await expect(accept(side)).rejects.toMatchObject({ statusCode: 422, statusMessage: 'Only a job has payslips.' })
    const acme = await job()
    await expect(accept(acme)).rejects.toMatchObject({ statusCode: 422 })
    await expect(accept('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ statusCode: 404 })
    expect(await db.select().from(sourceYears)).toEqual([])
  })

  it('counts the income documents of the year that were never read', async () => {
    const acme = await job()
    await slip('2026-01', { sourceId: acme })
    const unread = { personId, mime: 'application/pdf', sizeBytes: 1, fileName: 'Payslip.pdf' }
    await db.insert(documents).values([
      { ...unread, year: 2026, sha256: 'u1', kind: 'income' }, { ...unread, year: 2026, sha256: 'u2', kind: 'income' },
      { ...unread, year: 2026, sha256: 'u3', kind: 'income', binnedAt: new Date() }, { ...unread, year: 2026, sha256: 'u4', kind: 'income', damagedAt: new Date() },
      { ...unread, year: 2025, sha256: 'u5', kind: 'income' }, { ...unread, year: 2026, sha256: 'u6', kind: 'receipt' },
    ])
    expect((await view()).unreadPayslips).toBe(2)
  })
})

describe('what the payslip totals offer', () => {
  const none = { pcbSen: null, epfSen: null, socsoSen: null }
  const full = { complete: true, ...YEAR }
  it('offers nothing while incomplete, or when no payslip showed a figure', () => {
    expect(totalsOffer({ ...full, complete: false }, none, false)).toEqual({ state: 'incomplete' })
    expect(totalsOffer({ complete: true, ...none }, none, false)).toEqual({ state: 'incomplete' })
  })

  it('offers to use them the first time, and says so once they match', () => {
    expect(totalsOffer(full, none, false)).toEqual({ state: 'use', write: YEAR, previous: none })
    expect(totalsOffer(full, YEAR, false)).toEqual({ state: 'matches' })
    expect(totalsOffer({ ...full, socsoSen: null }, { ...YEAR, socsoSen: null }, false)).toEqual({ state: 'matches' })
  })

  it('offers an update, with only what differs, after a payslip is read again', () => {
    const offer = totalsOffer({ ...full, pcbSen: RM(3900) }, YEAR, false)
    expect(offer).toEqual({ state: 'update', write: { pcbSen: RM(3900) }, previous: { pcbSen: RM(3810) } })
    expect(offerLine(offer)).toBe('Tax RM\u00A03,810 → RM\u00A03,900')
    expect(offerLine(totalsOffer(full, { ...none, epfSen: RM(9000) }, false)))
      .toBe('Tax none → RM\u00A03,810 · EPF RM\u00A09,000 → RM\u00A09,240 · SOCSO none → RM\u00A0499.80')
    expect(offerLine(totalsOffer(full, none, false))).toBe('Tax RM\u00A03,810 · EPF RM\u00A09,240 · SOCSO RM\u00A0499.80')
    expect(offerLine({ state: 'matches' })).toBeNull()
  })

  it('leaves EA form figures alone, and fills only what the form left empty', () => {
    expect(totalsOffer({ ...full, pcbSen: RM(3900) }, YEAR, true)).toEqual({ state: 'ea' })
    expect(totalsOffer(full, { ...YEAR, epfSen: null }, true)).toEqual({ state: 'use', write: { epfSen: RM(9240) }, previous: { epfSen: null } })
    expect(totalsOffer(full, YEAR, true)).toEqual({ state: 'matches' })
  })

  it('names a figure no payslip showed', () => {
    const read = { found: 12, lacking: { pcbSen: [], epfSen: [], socsoSen: [] } }
    const every = ALL.map(Number)
    expect(unknownLine(read)).toBeNull()
    expect(unknownLine({ ...read, lacking: { ...read.lacking, socsoSen: every } })).toBe('No payslip showed SOCSO, so that figure is left as it is.')
    expect(unknownLine({ ...read, lacking: { ...read.lacking, pcbSen: every, socsoSen: every } })).toBe('No payslip showed tax or SOCSO, so those figures are left as they are.')
  })
})

describe('what Home says while the tax taken from pay is not known', () => {
  const acme = { id: 'a', name: 'Acme' }
  const month = (state: 'found' | 'disagree' | 'missing' | 'outside') => ({ state, documentIds: [], slips: state === 'found' ? 1 : state === 'disagree' ? 2 : 0, grossSen: null })
  const slipsOf = (found: number[], over: boolean, sums: Partial<typeof YEAR> = { pcbSen: RM(2832.5) }, disagree: number[] = []) => {
    const figures = { pcbSen: null, epfSen: null, socsoSen: null, ...sums }
    return {
      sourceId: 'a', months: ALL.map((_, i) => month(disagree.includes(i + 1) ? 'disagree' : found.includes(i + 1) ? 'found' : over || i < 11 ? 'missing' : 'outside')),
      found: found.length, expected: over ? 12 : 11, over, complete: over && found.length === 12, ...figures,
      // Unless a test says otherwise, a figure that is not there is one no payslip showed.
      lacking: { pcbSen: figures.pcbSen === null ? found : [], epfSen: figures.epfSen === null ? found : [], socsoSen: figures.socsoSen === null ? found : [] },
    }
  }
  const all = ALL.map(Number)
  const edit = { path: '/income', query: { change: 'edit', source: 'a' } }
  const prompt = (payslips: ReturnType<typeof slipsOf>[], unreadPayslips = 0) => pcbPrompt({ missingPcb: [acme], payslips, unreadPayslips })

  it('says nothing when every job has its figure', () => {
    expect(pcbPrompt({ missingPcb: [], payslips: [], unreadPayslips: 0 })).toBeNull()
  })

  it('asks for the figure to be typed when no payslip was read, or none of them shows tax', () => {
    const typed = { lead: null, link: { label: 'Add the PCB taken by Acme', to: edit }, after: 'Then you can see if you will get a refund.', typeIt: null }
    expect(prompt([])).toEqual(typed)
    expect(prompt([slipsOf([], true, {})])).toEqual(typed)
    expect(prompt([slipsOf(all, true, { pcbSen: null, epfSen: RM(9240) })])).toEqual(typed)
  })

  it('names the months to add, and leads to Add when no payslip is waiting to be read', () => {
    expect(prompt([slipsOf(all.filter(m => m !== 5 && m !== 9), true)])).toEqual({
      lead: '10 of 12 payslips from Acme read.', link: { label: 'Add May and September', to: { path: '/add' } },
      after: 'Then you can see if you will get a refund.', typeIt: edit,
    })
    expect(prompt([slipsOf(all.filter(m => m > 3), true)])?.link?.label).toBe('Add January, February and March')
    expect(prompt([slipsOf([1, 2, 3], true)])?.link?.label).toBe('Add the other 9 payslips')
    expect(prompt([slipsOf(all.filter(m => m !== 12), true)])?.link?.label).toBe('Add December')
  })

  it('leads to the unread payslips in Records when there are some', () => {
    const one = prompt([slipsOf(all.filter(m => m !== 5 && m !== 9), true)], 1)
    expect(one).toMatchObject({ lead: '10 of 12 payslips from Acme read. May and September are missing.', link: { label: 'Go to 1 unread payslip', to: { path: '/records', query: { show: 'payslips' } } } })
    expect(prompt([slipsOf([1, 2, 3], true)], 4)).toMatchObject({ lead: '3 of 12 payslips from Acme read. 9 months are missing.', link: { label: 'Go to 4 unread payslips' } })
  })

  it('says which payslip lacks the tax when only some do, and still asks for the figure once no more are coming', () => {
    const lacking = { ...slipsOf(all, true, { pcbSen: null, epfSen: RM(9240) }), lacking: { pcbSen: [12], epfSen: [], socsoSen: all } }
    expect(prompt([lacking])).toEqual({
      lead: 'Tax is missing on December\u2019s payslip.', link: { label: 'Add the PCB taken by Acme', to: edit }, after: 'Then you can see if you will get a refund.', typeIt: null,
    })
    const running = { ...slipsOf([1, 2, 3], false, { pcbSen: null }), lacking: { pcbSen: [2], epfSen: [], socsoSen: [] } }
    expect(prompt([running])).toEqual({ lead: 'Tax is missing on February\u2019s payslip, so the tax taken so far is not known.', link: null, after: null, typeIt: null })
  })

  it('leads to the two payslips that disagree before asking for anything else', () => {
    expect(prompt([slipsOf(all.filter(m => m !== 12), true, { pcbSen: RM(3492.5) }, [12])])).toEqual({
      lead: '11 of 12 payslips from Acme read. December has two payslips that disagree.', link: { label: 'Open them to check', to: { path: '/income', hash: '#income-a' } },
      after: 'Then you can see if you will get a refund.', typeIt: edit,
    })
    // While the year is running too, and when they are the only payslips there are.
    expect(prompt([slipsOf([1, 2], false, { pcbSen: RM(635) }, [3])])).toEqual({ lead: 'March has two payslips that disagree.', link: { label: 'Open them to check', to: { path: '/income', hash: '#income-a' } }, after: null, typeIt: null })
    expect(prompt([slipsOf([], true, {}, [3])])).toMatchObject({ lead: '0 of 12 payslips from Acme read. March has two payslips that disagree.', link: { label: 'Open them to check' } })
  })

  it('leads to the totals once every month is read', () => {
    expect(prompt([slipsOf(all, true, YEAR)])).toEqual({
      lead: 'All 12 payslips from Acme are read.', link: { label: 'Use their totals', to: { path: '/income', hash: '#income-a' } },
      after: 'Then you can see if you will get a refund.', typeIt: null,
    })
  })

  it('only says what is known while the year is running, and asks for nothing', () => {
    expect(prompt([slipsOf(all.filter(m => m !== 12), false)])).toEqual({ lead: 'RM\u00A02,832.50 tax taken from pay so far, from 11 payslips.', link: null, after: null, typeIt: null })
    expect(prompt([slipsOf([1], false, { pcbSen: null })])?.lead).toBe('No tax taken from pay so far, on 1 payslip.')
    // Months missing in a running year are named on the Income card, not asked for here.
    expect(prompt([slipsOf([1, 2], false)], 3)).toMatchObject({ link: null, typeIt: null })
  })
})
