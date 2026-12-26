import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { fileYear } from '../server/services/filing'
import { addSource, setSourceYear } from '../server/services/income'
import { addTaxpayer, saveInstalments, savePersonYear } from '../server/services/people'
import { settle } from '../server/services/settling'
import { yearView } from '../server/services/year'
import { RM, emptyTables, testDb } from './db'

let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(() => emptyTables(db))
const TODAY = '2027-04-02'

async function person(name: string, spouseOf?: string): Promise<string> {
  const p = await addTaxpayer(db, { name, birthDate: '1990-05-01', gender: spouseOf ? 'male' : 'female', ...(spouseOf ? { spouseOf } : {}) })
  return p.id
}
const details = (id: string, married = false) => savePersonYear(db, id, 2026, { maritalStatus: married ? 'married' : 'single', facts: { selfIsDisabled: false, isCitizen: true, ...(married ? { livedWithSpouseAllYear: true } : {}) } })
async function job(personId: string, total: number, pcb: number | null): Promise<string> {
  const { id } = await addSource(db, { personId, kind: 'job', name: 'Employer', startDate: '2026-01-01', monthlySen: RM(5000) })
  await setSourceYear(db, id, 2026, { totalSen: RM(total), pcbSen: pcb === null ? null : RM(pcb) })
  return id
}
const file = (personId: string, type: 'separate' | 'joint' = 'separate') => fileYear(db, { personId, year: 2026, filedOn: '2027-03-01', type }, TODAY)
const owed = async (id: string, year = 2027) => (await yearView(db, id, year, TODAY)).owed

describe('after filing', () => {
  it('says what is left to pay, on any year, until it is paid', async () => {
    const id = await person('Aina')
    await details(id)
    await job(id, 96_000, 100)
    expect(await owed(id)).toEqual([])
    await file(id)
    const { taxSen } = (await yearView(db, id, 2026, TODAY)).confirmed
    const [due] = await owed(id)
    expect(due).toEqual({ year: 2026, version: 1, sen: taxSen - RM(100), form: 'BE', due: '2027-04-30', hasInstalments: false, missingPcb: [] })

    const paid = { personId: id, year: 2026, version: 1, settled: true }
    await settle(db, paid)
    await settle(db, paid)
    expect(await owed(id)).toEqual([])
    expect((await yearView(db, id, 2026, TODAY)).filed?.settledSen).toBe(taxSen - RM(100))
    await settle(db, { ...paid, settled: false })
    expect(await owed(id)).toEqual([due])
  })

  it('shows a refund as money coming back', async () => {
    const id = await person('Aina')
    await details(id)
    await job(id, 96_000, 20_000)
    await file(id)
    expect((await owed(id))[0]?.sen).toBeLessThan(0)
  })

  it('counts only the difference when a year is filed again after paying', async () => {
    const id = await person('Aina')
    await details(id)
    const source = await job(id, 96_000, 0)
    await file(id)
    const [first] = await owed(id)
    await settle(db, { personId: id, year: 2026, version: 1, settled: true })
    await setSourceYear(db, source, 2026, { totalSen: RM(100_000), pcbSen: 0 })
    await file(id)
    const now = (await yearView(db, id, 2026, TODAY)).confirmed.taxSen
    expect((await owed(id))[0]).toMatchObject({ version: 2, sen: now - (first?.sen ?? 0) })
    await expect(settle(db, { personId: id, year: 2026, version: 1, settled: true })).rejects.toThrow('filed again')
  })

  it('asks for a missing PCB figure, and counts it when it is added after filing', async () => {
    const id = await person('Aina')
    await details(id)
    const source = await job(id, 96_000, null)
    await file(id)
    expect((await owed(id))[0]).toMatchObject({ sen: null, missingPcb: [{ id: source, name: 'Employer', personId: id }] })
    await setSourceYear(db, source, 2026, { pcbSen: RM(100) })
    const { taxSen } = (await yearView(db, id, 2026, TODAY)).confirmed
    expect((await owed(id))[0]).toMatchObject({ sen: taxSen - RM(100), missingPcb: [] })
  })

  it('asks for the spouse’s missing PCB figure on a joint return', async () => {
    const a = await person('Aina')
    const b = await person('Budi', a)
    await details(a, true)
    await details(b, true)
    await job(a, 96_000, 300)
    const theirs = await job(b, 36_000, null)
    await file(a, 'joint')
    expect((await owed(a))[0]).toMatchObject({ sen: null, missingPcb: [{ id: theirs, name: 'Employer', personId: b }] })
    expect(await owed(b)).toEqual([])
    await setSourceYear(db, theirs, 2026, { pcbSen: RM(50) })
    expect((await owed(a))[0]?.sen).toBe(((await yearView(db, a, 2026, TODAY)).filed?.taxSen ?? 0) - RM(350))
  })

  it('takes both spouses’ deductions off a joint return, and shows it to the one who filed', async () => {
    const a = await person('Aina')
    const b = await person('Budi', a)
    await details(a, true)
    await details(b, true)
    await job(a, 96_000, 300)
    await job(b, 36_000, 50)
    await file(a, 'joint')
    const filed = (await yearView(db, a, 2026, TODAY)).filed
    expect((await owed(a))[0]?.sen).toBe((filed?.taxSen ?? 0) - RM(350))
    expect(await owed(b)).toEqual([])
  })
})

describe('instalments paid to LHDN', () => {
  it('come off what is left, before and after filing', async () => {
    const id = await person('Aina')
    await details(id)
    await job(id, 96_000, 1000)
    await saveInstalments(db, id, 2026, RM(600))
    const view = await yearView(db, id, 2026, TODAY)
    expect(view.instalmentsSen).toBe(RM(600))
    expect(view.balance?.highSen).toBe(view.confirmed.taxSen - RM(1600))
    await file(id)
    expect((await owed(id))[0]).toMatchObject({ sen: view.confirmed.taxSen - RM(1600), hasInstalments: true })
  })

  it('can be added after filing, changed and taken away', async () => {
    const id = await person('Aina')
    await details(id)
    await job(id, 96_000, 1000)
    await file(id)
    const before = (await owed(id))[0]?.sen ?? 0
    await saveInstalments(db, id, 2026, RM(600))
    await saveInstalments(db, id, 2026, RM(700))
    expect((await owed(id))[0]?.sen).toBe(before - RM(700))
    await saveInstalments(db, id, 2026, null)
    expect((await owed(id))[0]).toMatchObject({ sen: before, hasInstalments: false })
  })

  it('give someone without a job a balance', async () => {
    const id = await person('Aina')
    await details(id)
    const { id: side } = await addSource(db, { personId: id, kind: 'side', name: 'Design', startDate: '2026-01-01', isRegular: true })
    await setSourceYear(db, side, 2026, { totalSen: RM(80_000) })
    expect((await yearView(db, id, 2026, TODAY)).balance).toBeNull()
    await saveInstalments(db, id, 2026, RM(500))
    const view = await yearView(db, id, 2026, TODAY)
    expect(view.balance?.highSen).toBe(view.confirmed.taxSen - RM(500))
  })

  it('count for both people on a joint return', async () => {
    const wife = await person('Aina')
    const husband = await person('Ben', wife)
    for (const id of [wife, husband]) {
      await details(id, true)
      await job(id, 60_000, 0)
    }
    await file(wife, 'joint')
    const before = (await owed(wife))[0]?.sen ?? 0
    await saveInstalments(db, wife, 2026, RM(100))
    await saveInstalments(db, husband, 2026, RM(200))
    expect((await owed(wife))[0]?.sen).toBe(before - RM(300))
    expect(await owed(husband)).toEqual([])
  })

  it('do not confirm details carried from another year, and stay in their own year', async () => {
    const id = await person('Aina')
    await savePersonYear(db, id, 2025, { maritalStatus: 'single' })
    await saveInstalments(db, id, 2026, RM(500))
    expect((await yearView(db, id, 2026, TODAY)).carriedFrom).toBe(2025)
    expect((await yearView(db, id, 2025, TODAY)).instalmentsSen).toBeNull()
  })
})
