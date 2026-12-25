import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { todayInMalaysia } from '../server/services/common'
import { addEvent, addSource, updateSource } from '../server/services/income'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { yearView } from '../server/services/year'
import { RM, emptyTables, testDb } from './db'

const zones = ['UTC', 'Asia/Kuala_Lumpur', 'America/Los_Angeles']
const originalZone = process.env.TZ
const TODAY = '2026-12-25'

let db: Db
let personId: string
beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  personId = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  await savePersonYear(db, personId, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
})
afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ
  else process.env.TZ = originalZone
})

const job = (name: string, startDate: string, monthly: number, endDate: string | null = null) =>
  addSource(db, { personId, kind: 'job', name, startDate, endDate, monthlySen: RM(monthly) })
const incomeIn = async (year: number) => {
  const view = await yearView(db, personId, year, TODAY)
  return { total: view.confirmed.incomeSen, names: view.sources.map(s => s.name) }
}

describe.each(zones)('with the server in %s', (zone) => {
  beforeEach(() => { process.env.TZ = zone })

  it('stores a 1 January bonus and counts it in the new year', async () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone)
    const { id } = await job('Employer', '2025-01-01', 5000, '2026-12-31')
    await addEvent(db, id, { kind: 'bonus', date: '2027-01-01', amountSen: RM(9000) })
    expect((await incomeIn(2026)).total).toBe(RM(60_000))
    expect(await incomeIn(2027)).toEqual({ total: RM(9000), names: ['Employer'] })
    const [source] = (await yearView(db, personId, 2027, TODAY)).sources
    expect(source?.events.map(e => e.date)).toEqual(['2027-01-01'])
  })

  it('starts the new year at midnight in Malaysia', () => {
    expect(todayInMalaysia(new Date('2026-12-31T15:59:59Z'))).toBe('2026-12-31')
    expect(todayInMalaysia(new Date('2026-12-31T16:00:00Z'))).toBe('2027-01-01')
  })
})

describe('changing jobs', () => {
  it('counts both employers for the days they overlap', async () => {
    await job('Old employer', '2024-01-01', 6000, '2026-06-30')
    await job('New employer', '2026-06-16', 8000)
    // 6 months at 6,000, then half of June and 6 months at 8,000.
    expect((await incomeIn(2026)).total).toBe(RM(36_000 + 4000 + 48_000))
    expect(await incomeIn(2027)).toEqual({ total: RM(96_000), names: ['New employer'] })
  })

  it('stops pay on the last day when leaving mid-month', async () => {
    const { id } = await job('Employer', '2025-01-01', 3000)
    await updateSource(db, id, { endDate: '2026-04-10' })
    // 3 full months, then 10 of 30 days in April.
    expect((await incomeIn(2026)).total).toBe(RM(9000 + 1000))
    expect(await incomeIn(2027)).toEqual({ total: 0, names: [] })
  })

  it('keeps a pay rise already entered for after the last day out of the total', async () => {
    const { id } = await job('Employer', '2025-01-01', 3000)
    await addEvent(db, id, { kind: 'rate', date: '2026-07-01', amountSen: RM(9000) })
    await updateSource(db, id, { endDate: '2026-04-10' })
    expect((await incomeIn(2026)).total).toBe(RM(10_000))
  })
})
