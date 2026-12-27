import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { addEvent, addSource, removeSource, setSourceYear, sourcesIn, updateSource } from '../server/services/income'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { yearView } from '../server/services/year'
import { checkYear } from '../server/services/year-checks'
import { RM, emptyTables, testDb } from './db'

const TODAY = '2027-01-10'
let db: Db
let personId: string
beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  personId = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  for (const year of [2024, 2025, 2026]) await savePersonYear(db, personId, year, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
})

const YEARS = [2024, 2025, 2026, 2027]
/** What each year counts for the one income recorded, or null in a year it is not listed in. */
async function counted(): Promise<Record<number, number | 'no amount' | null>> {
  const found: Record<number, number | 'no amount' | null> = {}
  for (const year of YEARS) {
    const [source] = await sourcesIn(db, personId, year)
    found[year] = !source ? null : source.basis === 'unknown' ? 'no amount' : source.sen
  }
  return found
}
const oneOff = (more: Partial<Parameters<typeof addSource>[1]> = {}) =>
  addSource(db, { personId, kind: 'side', name: 'Website for a client', isRegular: false, year: 2025, ...more })
const findings = async (year: number): Promise<string[]> => (await checkYear(db, personId, year, { today: TODAY })).map(f => f.kind)

describe('a one-off job paid in phases', () => {
  it('is in every year that has a payment, each with its own sum, with no dates typed', async () => {
    const { id } = await oneOff({ entries: [
      { kind: 'paid', date: '2025-11-20', amountSen: RM(3000), label: 'Phase 1' },
      { kind: 'paid', date: '2026-01-15', amountSen: RM(2000), label: 'Phase 2' },
      { kind: 'paid', date: '2026-03-30', amountSen: RM(3000), label: 'Phase 3' },
    ] })
    expect(await counted()).toEqual({ 2024: null, 2025: RM(3000), 2026: RM(5000), 2027: null })
    const [in2026] = await sourcesIn(db, personId, 2026)
    expect(in2026).toMatchObject({ id, outside: false, paidCount: 3, years: [{ year: 2025, sen: RM(3000) }, { year: 2026, sen: RM(5000) }] })
    expect(in2026?.events.map(e => e.label)).toEqual(['Phase 2', 'Phase 3'])
  })

  it('counts a cost in the year of its own date', async () => {
    await oneOff({ entries: [
      { kind: 'paid', date: '2025-11-20', amountSen: RM(3000), label: null }, { kind: 'paid', date: '2026-01-15', amountSen: RM(2000), label: null },
      { kind: 'cost', date: '2026-02-01', amountSen: RM(500), label: 'Hosting' },
    ] })
    expect(await counted()).toMatchObject({ 2025: RM(3000), 2026: RM(1500) })
  })

  it('lets a typed total win in its own year only', async () => {
    const { id } = await oneOff({ entries: [
      { kind: 'paid', date: '2025-11-20', amountSen: RM(3000), label: null }, { kind: 'paid', date: '2026-01-15', amountSen: RM(2000), label: null },
    ] })
    await setSourceYear(db, id, 2025, { totalSen: RM(2800) })
    expect(await counted()).toMatchObject({ 2025: RM(2800), 2026: RM(2000) })
    const [in2026] = await sourcesIn(db, personId, 2026)
    expect(in2026).toMatchObject({ basis: 'entries', years: [{ year: 2025, sen: RM(2800) }, { year: 2026, sen: RM(2000) }] })
  })

  it('stays a one-off in both years once answered, with nothing left to ask', async () => {
    await oneOff({ oneOffReason: 'One project for one client', entries: [
      { kind: 'paid', date: '2025-11-20', amountSen: RM(3000), label: null }, { kind: 'paid', date: '2026-01-15', amountSen: RM(5000), label: null },
    ] })
    for (const [year, sen] of [[2025, RM(3000)], [2026, RM(5000)]] as const) {
      const view = await yearView(db, personId, year, TODAY)
      expect(view.sources).toMatchObject([{ isRegular: false, oneOffReason: 'One project for one client', sen }])
      expect(view.form).toBe('BE')
      expect(view.confirmed.incomeSen).toBe(sen)
      expect(['regularMissing', 'sideIncomeMissing']).not.toContain(view.next.kind)
      expect(await findings(year)).not.toEqual(expect.arrayContaining(['sideWorkUnsorted']))
      expect(await findings(year)).not.toEqual(expect.arrayContaining(['incomeAmountMissing']))
    }
  })
})

describe('a one-off with dates', () => {
  it('is in both years of a two-year span, and a year with no amount says so', async () => {
    const { id } = await oneOff({ total: { year: 2026, totalSen: RM(8000) } })
    await updateSource(db, id, { startDate: '2025-11-01', endDate: '2026-03-31', hasDates: true })
    expect(await counted()).toEqual({ 2024: null, 2025: 'no amount', 2026: RM(8000), 2027: null })
    expect(await findings(2025)).toContain('incomeAmountMissing')
    expect(await findings(2026)).not.toContain('incomeAmountMissing')
    expect((await yearView(db, personId, 2025, TODAY)).confirmed.incomeSen).toBe(0)
  })

  it('is in all three years of a three-year span', async () => {
    const { id } = await oneOff({ year: 2024 })
    await updateSource(db, id, { startDate: '2024-12-01', endDate: '2026-02-01', hasDates: true })
    await setSourceYear(db, id, 2025, { totalSen: RM(4000) })
    expect(await counted()).toEqual({ 2024: 'no amount', 2025: RM(4000), 2026: 'no amount', 2027: null })
  })

  it('with no To is still going, so it is in every year from its start', async () => {
    const { id } = await oneOff()
    await updateSource(db, id, { startDate: '2025-11-01', endDate: null, hasDates: true })
    expect(await counted()).toEqual({ 2024: null, 2025: 'no amount', 2026: 'no amount', 2027: 'no amount' })
  })

  it('keeps a year with a payment when the dates are changed to leave it out', async () => {
    const { id } = await oneOff({ entries: [
      { kind: 'paid', date: '2025-11-20', amountSen: RM(3000), label: null }, { kind: 'paid', date: '2026-01-15', amountSen: RM(2000), label: null },
    ] })
    await updateSource(db, id, { startDate: '2025-11-01', endDate: '2026-03-31', hasDates: true })
    await updateSource(db, id, { startDate: '2026-01-01', endDate: '2026-03-31', hasDates: true })
    expect(await counted()).toEqual({ 2024: null, 2025: RM(3000), 2026: RM(2000), 2027: null })
    expect((await sourcesIn(db, personId, 2025))[0]).toMatchObject({ outside: true, events: [{ amountSen: RM(3000) }] })
    expect((await sourcesIn(db, personId, 2026))[0]).toMatchObject({ outside: false })
    // A payment before the start the person typed does not move that start.
    await addEvent(db, id, { kind: 'paid', date: '2025-12-05', amountSen: RM(100) })
    expect((await sourcesIn(db, personId, 2026))[0]).toMatchObject({ startDate: '2026-01-01' })
  })

  it('refuses a To before its From', async () => {
    const { id } = await oneOff()
    await expect(updateSource(db, id, { startDate: '2026-03-01', endDate: '2025-11-01', hasDates: true })).rejects.toThrow('The end date is before the start date.')
  })

  it('goes back to its money alone when the dates are taken away', async () => {
    const { id } = await oneOff({ total: { year: 2026, totalSen: RM(8000) } })
    await updateSource(db, id, { startDate: '2025-11-01', endDate: '2026-03-31', hasDates: true })
    await updateSource(db, id, { endDate: null, hasDates: false })
    expect(await counted()).toEqual({ 2024: null, 2025: null, 2026: RM(8000), 2027: null })
  })
})

describe('without dates, as before', () => {
  it('a one-off with no money is in its first year only', async () => {
    await oneOff()
    expect(await counted()).toEqual({ 2024: null, 2025: 'no amount', 2026: null, 2027: null })
  })

  it('a one-off with money is only in the years it was paid in, even with an end date left from before', async () => {
    const { id } = await oneOff({ startDate: '2025-02-01', endDate: '2026-06-30' })
    await setSourceYear(db, id, 2026, { totalSen: RM(900) })
    expect(await counted()).toEqual({ 2024: null, 2025: null, 2026: RM(900), 2027: null })
    expect((await sourcesIn(db, personId, 2026))[0]).toMatchObject({ outside: false, hasDates: false })
  })

  it('regular work and other income follow their dates and keep a year with money outside them', async () => {
    const { id } = await addSource(db, { personId, kind: 'side', name: 'Tutoring', isRegular: true, startDate: '2025-06-01', endDate: '2026-02-28' })
    await setSourceYear(db, id, 2024, { totalSen: RM(700) })
    expect(await counted()).toEqual({ 2024: RM(700), 2025: 'no amount', 2026: 'no amount', 2027: null })
    expect((await sourcesIn(db, personId, 2024))[0]).toMatchObject({ outside: true })
  })

  it('leaves a removed one-off out of every year its dates and payments touch', async () => {
    const { id } = await oneOff({ entries: [{ kind: 'paid', date: '2025-11-20', amountSen: RM(3000), label: null }] })
    await updateSource(db, id, { startDate: '2025-11-01', endDate: '2026-03-31', hasDates: true })
    await removeSource(db, id)
    expect(await counted()).toEqual({ 2024: null, 2025: null, 2026: null, 2027: null })
    expect(await findings(2026)).not.toContain('incomeAmountMissing')
  })
})
