import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { missingMonths, payslipLine } from '../app/utils/payslip'
import type { Db } from '../db/client'
import { documentLinks, documentPay, documents, sourceYears } from '../db/schema'
import { addSource, type NewSource } from '../server/services/income'
import { payslipMonths } from '../server/services/payslips'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { yearView } from '../server/services/year'
import { RM, emptyTables, testDb } from './db'

const TODAY = '2027-01-10'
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
interface Slip { form?: 'payslip' | 'EA' | 'other', sourceId?: string, readAt?: string, year?: number, binned?: boolean, pcb?: number | null, epf?: number | null, socso?: number | null }
/** A pay document as an AI reading left it, for one month. */
async function slip(period: string | null, { form = 'payslip', sourceId, readAt, year = 2026, binned = false, pcb = 317.5, epf = 770, socso = 41.65 }: Slip = {}): Promise<string> {
  const [row] = await db.insert(documents).values({
    personId, year, sha256: `hash-${n++}`, mime: 'application/pdf', sizeBytes: 1, fileName: 'Payslip.pdf', kind: 'income', binnedAt: binned ? new Date() : null,
  }).returning({ id: documents.id })
  if (!row) throw new Error('no document')
  const sen = (amount: number | null): number | null => amount === null ? null : RM(amount)
  await db.insert(documentPay).values({
    documentId: row.id, form, period, year: 2026, employer: 'Acme Sdn Bhd', grossSen: RM(7000), pcbSen: sen(pcb), epfSen: sen(epf), socsoSen: sen(socso),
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

  it('counts one payslip for a month that two of them claim: the one read last', async () => {
    const acme = await job()
    const first = await slip('2026-02', { sourceId: acme, readAt: '2026-03-01T00:00:00Z', pcb: 100, epf: 700, socso: null })
    const second = await slip('2026-02', { sourceId: acme, readAt: '2026-03-05T00:00:00Z', pcb: 317.5, epf: 770, socso: 41.65 })
    await slip('2026-01', { sourceId: acme, readAt: '2026-03-09T00:00:00Z', pcb: 300, epf: null, socso: null })
    const [found] = await months()
    expect(found).toMatchObject({ found: 2, pcbSen: RM(617.5), epfSen: RM(770), socsoSen: RM(41.65) })
    expect(found?.months[1]).toEqual({ state: 'found', documentId: second })
    expect(first).not.toBe(second)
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
    expect(found?.months.slice(0, 2)).toEqual([{ state: 'found', documentId: here }, { state: 'found', documentId: null }])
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
    expect({ ...after, payslips: null }).toEqual({ ...bare, payslips: null })
    expect(after.pcbSen).toBeNull()
    expect(after.sources[0]?.figures).toEqual({ totalSen: null, pcbSen: null, epfSen: null, socsoSen: null })
    expect(await db.select().from(sourceYears)).toEqual([])
  })
})

describe('the payslips of a job in words', () => {
  const none = { sourceId: 's', found: 2, expected: 2, pcbSen: null, epfSen: RM(1540), socsoSen: null, months: [] }
  it('leaves out a figure that no payslip had, and says nothing is missing when nothing is', () => {
    expect(payslipLine(none)).toBe('2 of 2 payslips · EPF RM\u00A01,540')
    expect(missingMonths(none)).toBeNull()
    expect(payslipLine({ ...none, found: 1, expected: 1, epfSen: null })).toBe('1 of 1 payslip')
  })
})
