import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { yearBarLine } from '../app/utils/year-summary'
import type { Db } from '../db/client'
import { addClaim, updateClaim } from '../server/services/claims'
import { fileYear } from '../server/services/filing'
import { addSource } from '../server/services/income'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { taxByYear, yearView, type YearTax } from '../server/services/year'
import { MIN_SHARE, yearBars } from '../shared/year-summary'
import { RM, emptyTables, testDb } from './db'

let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(() => emptyTables(db))

const TODAY = '2026-12-25'
async function single(): Promise<string> {
  const p = await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })
  for (const year of [2024, 2025, 2026]) await savePersonYear(db, p.id, year, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
  return p.id
}
const job = (personId: string, startDate: string, monthly: number | null, endDate: string | null = null) =>
  addSource(db, { personId, kind: 'job', name: 'Employer', startDate, endDate, monthlySen: monthly === null ? null : RM(monthly) })

describe('tax by year', () => {
  it('gives each year with income its tax and reliefs, as the Year page works them out', async () => {
    const id = await single()
    await job(id, '2025-01-01', 8000)
    await addClaim(db, { personId: id, year: 2026, code: 'LIFESTYLE', amountSen: RM(1000), claimant: 'self', status: 'confirmed' })
    const rows = await taxByYear(db, id, TODAY)
    expect(rows.map(r => r.year)).toEqual([2025, 2026])
    for (const row of rows) {
      const view = await yearView(db, id, row.year, TODAY)
      // The lower figure, which the summary at the top of the page is split by.
      expect(row).toEqual({ year: row.year, taxSen: view.possible.taxSen, reliefSen: view.possible.reliefSen, filed: false })
      expect(view.possible.taxSen).toBeLessThanOrEqual(view.confirmed.taxSen)
    }
    expect(rows[0]!.taxSen).toBeGreaterThan(0)
  })

  it('leaves out a year with no income, and has nothing to compare with one year', async () => {
    const id = await single()
    expect(await taxByYear(db, id, TODAY)).toEqual([])
    await job(id, '2026-01-01', 8000)
    // A receipt makes 2025 a year of theirs, without income in it.
    await addClaim(db, { personId: id, year: 2025, code: 'LIFESTYLE', amountSen: RM(100), claimant: 'self', status: 'confirmed' })
    expect((await taxByYear(db, id, TODAY)).map(r => r.year)).toEqual([2026])
  })

  it('shows what was filed, whatever was changed since', async () => {
    const id = await single()
    await job(id, '2025-01-01', 8000)
    const claim = await addClaim(db, { personId: id, year: 2025, code: 'LIFESTYLE', amountSen: RM(1000), claimant: 'self', status: 'confirmed' })
    await fileYear(db, { personId: id, year: 2025, filedOn: '2026-03-01', type: 'separate' }, '2026-03-02')
    const filed = (await yearView(db, id, 2025, TODAY)).filed
    await updateClaim(db, claim.id, { amountSen: RM(2000) })
    const [row] = await taxByYear(db, id, TODAY)
    expect(row).toEqual({ year: 2025, taxSen: filed?.taxSen, reliefSen: filed?.figures?.reliefSen, filed: true })
  })

  it('has no figure for a year whose income has no amount, or that is on the spouse’s return', async () => {
    const id = await single()
    await job(id, '2025-01-01', null)
    expect(await taxByYear(db, id, TODAY)).toEqual([{ year: 2025, taxSen: null, reliefSen: null, filed: false }, { year: 2026, taxSen: null, reliefSen: null, filed: false }])

    await emptyTables(db)
    const a = await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })
    const b = await addTaxpayer(db, { name: 'Badrul', birthDate: '1990-05-01', gender: 'male', spouseOf: a.id })
    for (const p of [a, b]) await savePersonYear(db, p.id, 2026, { maritalStatus: 'married', facts: { selfIsDisabled: false, livedWithSpouseAllYear: true, isCitizen: true } })
    await addSource(db, { personId: a.id, kind: 'job', name: 'JA', startDate: '2026-01-01', monthlySen: RM(1000) })
    await addSource(db, { personId: b.id, kind: 'job', name: 'JB', startDate: '2026-01-01', monthlySen: RM(9000) })
    await fileYear(db, { personId: b.id, year: 2026, filedOn: '2027-03-01', type: 'joint' }, '2027-03-02')
    expect(await taxByYear(db, a.id, '2027-03-02')).toContainEqual({ year: 2026, taxSen: null, reliefSen: null, filed: true })
    expect((await taxByYear(db, b.id, '2027-03-02')).find(r => r.year === 2026)).toMatchObject({ filed: true, taxSen: expect.any(Number) })
  })

  it('keeps the last five years', async () => {
    const id = await single()
    await job(id, '2019-01-01', 8000)
    const rows = await taxByYear(db, id, TODAY)
    expect(rows.length).toBeLessThanOrEqual(5)
    expect(rows.at(-1)?.year).toBe(2026)
    expect(rows.map(r => r.year)).toEqual([...rows.map(r => r.year)].sort())
  })
})

describe('the chart of tax by year', () => {
  const row = (year: number, taxSen: number | null, over: Partial<YearTax> = {}): YearTax => ({ year, taxSen, reliefSen: taxSen === null ? null : RM(21_400), filed: false, ...over })

  it('is drawn once there are two years, each bar against the year with the most tax', () => {
    expect(yearBars([row(2026, RM(4000))])).toEqual([])
    expect(yearBars([row(2025, RM(2000)), row(2026, RM(4000))]).map(b => [b.year, b.width])).toEqual([[2025, 50], [2026, 100]])
  })

  it('gives a small tax a bar that can be seen, and no bar to none or to a year not worked out', () => {
    expect(yearBars([row(2024, RM(1)), row(2025, 0), row(2026, RM(4000)), row(2023, null)]).map(b => b.width)).toEqual([MIN_SHARE, 0, 100, 0])
    expect(yearBars([row(2025, 0), row(2026, 0)]).map(b => b.width)).toEqual([0, 0])
  })

  it('says each year in words', () => {
    expect(yearBarLine(row(2026, RM(4310.4)))).toBe('RM 4,310 estimated tax, RM 21,400 reliefs')
    expect(yearBarLine(row(2025, RM(4310.4), { filed: true }))).toBe('RM 4,310.40 tax filed, RM 21,400 reliefs')
    expect(yearBarLine(row(2025, 0))).toBe('No tax, RM 21,400 reliefs')
    expect(yearBarLine(row(2024, null))).toBe('Not worked out yet')
    expect(yearBarLine(row(2024, null, { filed: true }))).toBe('Filed on your spouse’s return')
  })
})
