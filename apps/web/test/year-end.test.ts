import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { yearEnd } from '../app/utils/year-end'
import { addClaim } from '../server/services/claims'
import { addSource } from '../server/services/income'
import { addChild, addTaxpayer, savePersonYear } from '../server/services/people'
import { yearView } from '../server/services/year'
import { RM, emptyTables, testDb } from './db'

let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(() => emptyTables(db))

const TODAY = '2026-12-26'

async function earning(monthly: number | null): Promise<string> {
  const p = await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })
  await savePersonYear(db, p.id, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
  await addSource(db, { personId: p.id, kind: 'job', name: 'Employer', startDate: '2026-01-01', endDate: null, monthlySen: monthly === null ? null : RM(monthly) })
  return p.id
}
const claim = (personId: string, code: string, ringgit: number) =>
  addClaim(db, { personId, year: 2026, code, amountSen: RM(ringgit), claimant: 'self', status: 'confirmed' })
const at = async (id: string, today = TODAY) => yearEnd(await yearView(db, id, 2026, today), today)

describe('before 31 December', () => {
  it('asks about common spending first, then offers savings with what each saves', async () => {
    const id = await earning(8000)
    const view = await yearView(db, id, 2026, TODAY)
    const found = yearEnd(view, TODAY)
    expect(found?.paid.map(p => p.code)).toEqual(['INSURANCE_EDU_MEDICAL', 'LIFESTYLE', 'LIFESTYLE_SPORTS', 'MEDICAL_CHECKUP'])
    expect(found?.save.map(s => [s.code, s.leftSen])).toEqual([['PRS_ANNUITY', RM(3000)], ['EPF_VOLUNTARY', RM(3000)]])
    const prs = view.possible.reliefs.find(r => r.code === 'PRS_ANNUITY')
    expect(found?.save[0]?.worthSen).toBe(prs?.couldSaveSen)
    expect(found?.save[0]?.worthSen).toBeGreaterThan(0)
  })

  it('stops asking about a relief once something is claimed under it', async () => {
    const id = await earning(8000)
    await claim(id, 'LIFESTYLE', 100)
    await claim(id, 'PRS_ANNUITY', 3000)
    const found = await at(id)
    expect(found?.paid.map(p => p.code)).not.toContain('LIFESTYLE')
    expect(found?.save.map(s => s.code)).toEqual(['EPF_VOLUNTARY'])
  })

  it('offers only what is left of a saving already started', async () => {
    const id = await earning(8000)
    await claim(id, 'PRS_ANNUITY', 1000)
    expect((await at(id))?.save[0]).toMatchObject({ code: 'PRS_ANNUITY', leftSen: RM(2000) })
  })

  it('offers SSPN only to someone with a child', async () => {
    const id = await earning(8000)
    expect((await at(id))?.save.map(s => s.code)).not.toContain('SSPN')
    await addChild(db, { name: 'Adam', birthDate: '2020-02-02', claimedBy: id })
    expect((await at(id))?.save.map(s => s.code)).toContain('SSPN')
  })

  it.each(['2026-11-30', '2027-01-01'])('stays away on %s', async (today) => {
    expect(await at(await earning(8000), today)).toBeNull()
  })

  it('stays away when no tax is due or pay is missing', async () => {
    expect(await at(await earning(2000))).toBeNull()
    expect(await at(await earning(null))).toBeNull()
  })
})
