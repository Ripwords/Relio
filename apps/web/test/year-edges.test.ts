import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import { childYears, people } from '../db/schema'
import { addClaim } from '../server/services/claims'
import { fileYear } from '../server/services/filing'
import { addSource, setSourceYear } from '../server/services/income'
import { addChild, addTaxpayer, childrenIn, listPeople, removePerson, saveChildYear, savePersonYear, savePriorClaims } from '../server/services/people'
import { yearView } from '../server/services/year'
import { RM, emptyTables, testDb } from './db'

let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(() => emptyTables(db))

const AFTER = '2027-03-02'

async function single(years = [2026]): Promise<string> {
  const p = await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })
  for (const y of years) await savePersonYear(db, p.id, y, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
  return p.id
}
async function couple(facts = {}) {
  const a = await addTaxpayer(db, { name: 'Adam', birthDate: '1988-01-01', gender: 'male' })
  // Added well before the spouse: the test database's clock can give both the same time.
  await db.update(people).set({ createdAt: new Date('2026-01-01') }).where(eq(people.id, a.id))
  const b = await addTaxpayer(db, { name: 'Bella', birthDate: '1989-01-01', gender: 'female', spouseOf: a.id })
  for (const id of [a.id, b.id]) {
    await savePersonYear(db, id, 2026, { maritalStatus: 'married', facts: { selfIsDisabled: false, livedWithSpouseAllYear: true, isCitizen: true, ...facts } })
  }
  return { a: a.id, b: b.id }
}
const job = (personId: string, monthly: number, startDate = '2026-01-01') =>
  addSource(db, { personId, kind: 'job', name: 'Employer', startDate, endDate: null, monthlySen: RM(monthly) })
const claim = (personId: string, year: number, code: string, amount: number, status: 'suggested' | 'confirmed' = 'confirmed') =>
  addClaim(db, { personId, year, code, amountSen: RM(amount), claimant: 'self', status })

describe('EPF and SOCSO', () => {
  it('keeps the EA figures while a claim for the same relief is only suggested', async () => {
    const id = await single()
    const j = await job(id, 8000)
    await setSourceYear(db, j.id, 2026, { totalSen: RM(96_000), epfSen: RM(10_560), socsoSen: RM(350) })
    await claim(id, 2026, 'EPF_CONTRIBUTION', 100, 'suggested')
    const view = await yearView(db, id, 2026, AFTER)
    expect(view.confirmed.chargeableSen).toBe(RM(82_650))
    expect(view.confirmed.taxSen).toBe(RM(6103.5))
    expect(view.possible.taxSen).toBe(RM(6103.5))
  })
  it('does not count a suggested receipt on top of the same money on the EA form', async () => {
    const id = await single()
    const j = await job(id, 8000)
    await setSourceYear(db, j.id, 2026, { totalSen: RM(96_000), epfSen: RM(4000), socsoSen: RM(150) })
    await claim(id, 2026, 'SOCSO_EIS', 150, 'suggested')
    const view = await yearView(db, id, 2026, AFTER)
    expect(view.possible.reliefSen).toBe(RM(9000 + 4000 + 150))
  })
  it('keeps the estimate while only the EA total is known, and takes 0 as an answer', async () => {
    const id = await single()
    const j = await job(id, 8000)
    await setSourceYear(db, j.id, 2026, { totalSen: RM(96_000) })
    const partly = await yearView(db, id, 2026, AFTER)
    expect(partly.confirmed.taxSen).toBe(RM(6930))
    expect(partly.possible.taxSen).toBe(RM(6103.5))
    expect(partly.suggested.map(s => s.code)).toEqual(['EPF_CONTRIBUTION', 'SOCSO_EIS'])
    expect(partly.next.kind).toBe('eaMissing')
    await setSourceYear(db, j.id, 2026, { epfSen: 0, socsoSen: 0 })
    const done = await yearView(db, id, 2026, AFTER)
    expect(done.suggested).toEqual([])
    expect(done.possible.taxSen).toBe(RM(6930))
    expect(done.next.kind).toBe('file')
  })
})

it('a spouse added as married is married on both records, so neither is asked', async () => {
  const id = await single()
  const add = (name: string, marriedSince?: number) => addTaxpayer(db, { name, birthDate: '1989-01-01', gender: 'female', spouseOf: id, marriedSince })
  const spouse = await add('Bella', 2026)
  expect((await yearView(db, id, 2026, AFTER)).person.maritalStatus).toBe('married')
  expect((await yearView(db, spouse.id, 2026, AFTER)).person.maritalStatus).toBe('married')
})

describe('the return', () => {
  it('is open once the year ends, even while something else is still to do, and late after the last day', async () => {
    const id = await single()
    await job(id, 8000)
    const on = async (today: string) => (await yearView(db, id, 2026, today))
    expect((await on('2026-12-31')).filing).toBeNull()
    const open = await on('2027-01-01')
    expect(open.filing).toBe('open')
    expect(open.next.kind).toBe('eaMissing')
    const lastDay = open.dueOnline ?? open.due
    expect((await on(lastDay)).filing).toBe('open')
    expect((await on('2027-12-01')).filing).toBe('late')
    await fileYear(db, { personId: id, year: 2026, filedOn: '2027-03-01', type: 'separate' }, AFTER)
    expect((await on('2027-12-01')).filing).toBeNull()
  })
})

describe('last year, when it was never marked as filed', () => {
  const at = async (id: string, year: number, today: string) => (await yearView(db, id, year, today)).unfiledYear
  it('is mentioned on the year after once the last day has passed, until it is filed', async () => {
    const id = await single()
    await job(id, 8000)
    await claim(id, 2026, 'LIFESTYLE', 500)
    expect(await at(id, 2027, '2027-07-15')).toBeNull()
    expect(await at(id, 2027, '2027-08-10')).toBe(2026)
    expect(await at(id, 2026, '2027-08-10')).toBeNull()
    await fileYear(db, { personId: id, year: 2026, filedOn: '2027-03-01', type: 'separate' }, AFTER)
    expect(await at(id, 2027, '2027-08-10')).toBeNull()
  })
  it('is left alone when no claim was confirmed for it', async () => {
    const id = await single()
    await job(id, 8000)
    await claim(id, 2026, 'LIFESTYLE', 500, 'suggested')
    expect(await at(id, 2027, '2027-08-10')).toBeNull()
  })
})

describe('what counts as changed after filing', () => {
  const fileIt = (personId: string, year: number) => fileYear(db, { personId, year, filedOn: '2027-03-01', type: 'separate' }, AFTER)
  it('ignores claims made for later years', async () => {
    const id = await single([2025])
    await job(id, 5000, '2025-01-01')
    await claim(id, 2025, 'LIFESTYLE', 500)
    await fileIt(id, 2025)
    await claim(id, 2026, 'LIFESTYLE', 1000)
    await claim(id, 2024, 'LIFESTYLE', 1000)
    const view = await yearView(db, id, 2025, AFTER)
    expect(view.filed?.changed).toBe(false)
    expect(view.next.kind).toBe('done')
  })
  it('notices an earlier claim that uses up a limit the filed return relied on', async () => {
    const id = await single([2026])
    await job(id, 5000)
    await savePriorClaims(db, id, 'TRAVEL_LEVY', [])
    await claim(id, 2026, 'TRAVEL_LEVY', 20)
    await fileIt(id, 2026)
    expect((await yearView(db, id, 2026, AFTER)).filed?.changed).toBe(false)
    await savePriorClaims(db, id, 'TRAVEL_LEVY', [2020, 2021])
    expect((await yearView(db, id, 2026, AFTER)).filed?.changed).toBe(true)
  })
  it('keeps the answers it was filed with when another year is edited', async () => {
    const id = await single([2024])
    await job(id, 5000, '2025-01-01')
    const child = await addChild(db, { name: 'Kid', birthDate: '2015-01-01', claimedBy: id })
    await saveChildYear(db, child.id, 2026, { shares: { [id]: 100 } })
    await fileYear(db, { personId: id, year: 2025, filedOn: '2027-03-01', type: 'separate', detailsSame: true }, AFTER)
    await savePersonYear(db, id, 2024, { maritalStatus: 'divorced' })
    await savePersonYear(db, id, 2026, { maritalStatus: 'married' })
    await saveChildYear(db, child.id, 2026, { shares: { [id]: 50 } })
    await saveChildYear(db, child.id, 2024, { shares: { [id]: 0 } })
    const view = await yearView(db, id, 2025, AFTER)
    expect(view.person.maritalStatus).toBe('single')
    expect(view.filed?.changed).toBe(false)
  })
  it('ignores a child claimed entirely by the other spouse', async () => {
    const { a, b } = await couple()
    await job(a, 5000)
    await fileIt(a, 2026)
    await addChild(db, { name: 'Kid', birthDate: '2015-01-01', claimedBy: b })
    expect((await yearView(db, a, 2026, AFTER)).filed?.changed).toBe(false)
  })
})

describe('trips and claims from other years', () => {
  it('allows the first two departure levies and refuses the third', async () => {
    const id = await single([2025, 2026, 2027])
    await job(id, 6000, '2025-01-01')
    await savePriorClaims(db, id, 'TRAVEL_LEVY', [])
    for (const year of [2025, 2026, 2027]) await claim(id, year, 'TRAVEL_LEVY', 20)
    const levy = async (year: number) => (await yearView(db, id, year, AFTER)).confirmed.rebates.levySen
    expect([await levy(2025), await levy(2026), await levy(2027)]).toEqual([RM(20), RM(20), 0])
  })
  it('counts a trip once when it is both recorded and named as an earlier trip', async () => {
    const id = await single([2025, 2026])
    await job(id, 6000, '2025-01-01')
    await savePriorClaims(db, id, 'TRAVEL_LEVY', [2025])
    for (const year of [2025, 2026]) await claim(id, year, 'TRAVEL_LEVY', 20)
    expect((await yearView(db, id, 2026, AFTER)).confirmed.rebates.levySen).toBe(RM(20))
  })
})

describe('a relief allowed once every two years', () => {
  async function mother(claimedIn: number[]) {
    const id = await single([2024, 2025, 2026])
    await job(id, 6000, '2024-01-01')
    const child = await addChild(db, { name: 'Kid', birthDate: '2024-02-01', claimedBy: id })
    const ids = new Map<number, string>()
    for (const year of claimedIn) {
      ids.set(year, (await addClaim(db, { personId: id, year, code: 'BREASTFEEDING', amountSen: RM(800), claimant: 'child', childId: child.id, status: 'confirmed' })).id)
    }
    const inYear = async (year: number) => (await yearView(db, id, year, AFTER)).confirmed.claims.find(c => c.id === ids.get(year))
    return { id, inYear }
  }
  it('is not used up by a claim that was itself refused', async () => {
    const { id, inYear } = await mother([2024, 2025, 2026])
    await savePriorClaims(db, id, 'BREASTFEEDING', [])
    expect([(await inYear(2024))?.status, (await inYear(2025))?.status, (await inYear(2026))?.status]).toEqual(['counted', 'ineligible', 'counted'])
  })
  it('asks about earlier years when the claims recorded here do not settle it', async () => {
    const { inYear } = await mother([2024, 2026])
    expect(await inYear(2026)).toMatchObject({ status: 'needsInfo', missing: [{ key: 'history', code: 'BREASTFEEDING' }] })
  })
  it('does not ask when they do', async () => {
    const { inYear } = await mother([2025, 2026])
    expect(await inYear(2026)).toMatchObject({ status: 'ineligible', missing: [] })
  })
})

describe('answers a spouse gives about themselves', () => {
  it('replace what the other one said about them', async () => {
    const { a, b } = await couple({ spouseIsDisabled: false })
    await savePersonYear(db, b, 2026, { facts: { selfIsDisabled: true } })
    await job(b, 3000)
    const { person } = await yearView(db, a, 2026, AFTER)
    expect(person.facts).toMatchObject({ spouseIsDisabled: true, spouseHasIncome: true })
    expect(person.fromSpouse).toEqual(['spouseHasIncome', 'spouseIsDisabled'])
  })
  it('leave the other answer alone until they are given', async () => {
    const { a } = await couple({ spouseIsDisabled: true, selfIsDisabled: null, spouseHasIncome: false })
    const { person } = await yearView(db, a, 2026, AFTER)
    expect(person.facts).toMatchObject({ spouseIsDisabled: true, spouseHasIncome: false })
    expect(person.fromSpouse).toEqual([])
  })
})

describe('one-off work and a spouse’s income', () => {
  it('belongs only to its own year', async () => {
    const { a, b } = await couple({ spouseHasIncome: false })
    await job(a, 6000)
    await addSource(db, { personId: b, kind: 'side', name: 'Gig', startDate: '2025-06-01', isRegular: false, year: 2025, totalSen: RM(500) })
    expect((await yearView(db, b, 2026, AFTER)).sources).toEqual([])
    expect((await yearView(db, b, 2025, AFTER)).sources).toHaveLength(1)
    const view = await yearView(db, a, 2026, AFTER)
    expect(view.person.facts.spouseHasIncome).toBe(false)
    expect(view.confirmed.taxSen).toBe(RM(2490))
  })
  it('never lets an unknown amount replace an answer', async () => {
    const { a, b } = await couple({ spouseHasIncome: false })
    await job(a, 6000)
    const gig = await addSource(db, { personId: b, kind: 'side', name: 'Shop', startDate: '2026-06-01', isRegular: true })
    expect((await yearView(db, a, 2026, AFTER)).person.facts.spouseHasIncome).toBe(false)
    await setSourceYear(db, gig.id, 2026, { totalSen: RM(500) })
    expect((await yearView(db, a, 2026, AFTER)).person.facts.spouseHasIncome).toBe(true)
  })
})

describe('advice on children', () => {
  it.each([['half each', 50, 50], ['nobody', 0, 0]])('is the same from both pages when claimed by %s', async (_, shareA, shareB) => {
    const { a, b } = await couple()
    await job(a, 5000)
    await job(b, 14_000)
    const child = await addChild(db, { name: 'Kid', birthDate: '2018-01-01', claimedBy: a })
    await saveChildYear(db, child.id, 2026, { shares: { [a]: shareA, [b]: shareB } })
    const [mine, theirs] = [await yearView(db, a, 2026, AFTER), await yearView(db, b, 2026, AFTER)]
    expect(mine.household?.moveChildren).toEqual([{ childId: child.id, to: b }])
    expect(theirs.household?.moveChildren).toEqual([{ childId: child.id, to: b }])
    expect(theirs.household?.savingSen).toBe(mine.household?.savingSen)
    expect(mine.household?.savingSen).toBeGreaterThan(0)
  })
})

describe('unknown stays unknown', () => {
  it('does not save assumed answers with a child’s shares', async () => {
    const id = await single()
    const child = await addChild(db, { name: 'Kid', birthDate: '2007-03-01', claimedBy: id })
    await saveChildYear(db, child.id, 2024, { shares: { [id]: 50 } })
    const at = async (year: number) => (await childrenIn(db, year)).find(c => c.id === child.id)
    expect(await at(2024)).toMatchObject({ isDisabled: false, isMarried: false, education: 'none', shares: { [id]: 50 } })
    expect(await at(2026)).toMatchObject({ isDisabled: null, isMarried: null, education: null, shares: { [id]: 50 } })
    await saveChildYear(db, child.id, 2024, { isDisabled: true })
    await saveChildYear(db, child.id, 2024, { shares: { [id]: 100 } })
    expect(await at(2026)).toMatchObject({ isDisabled: true })
    const rows = await db.select().from(childYears)
    expect(rows.find(r => r.year === 2024)).toMatchObject({ education: null, isMarried: null, incomeExceedsRelief: null })
  })
  it('takes no answers from a later year, and asks', async () => {
    const id = await single([2026])
    await savePersonYear(db, id, 2026, { maritalStatus: 'divorced' })
    await job(id, 5000, '2023-01-01')
    const view = await yearView(db, id, 2023, AFTER)
    expect(view.carriedFrom).toBeNull()
    expect(view.person.maritalStatus).toBeNull()
    expect(view.next).toEqual({ kind: 'question', question: { key: 'maritalStatus' } })
  })
  it('takes only “single” from a later year, because it means never married', async () => {
    const id = await single([2026])
    await job(id, 5000, '2023-01-01')
    const view = await yearView(db, id, 2023, AFTER)
    expect(view.carriedFrom).toBeNull()
    expect(view.person).toMatchObject({ maritalStatus: 'single', maritalFrom: 'later', maritalFromYear: 2026 })
    expect(view.person.facts.isCitizen).toBeNull()
  })
})

describe('removing a person', () => {
  it('refuses yourself and removes a spouse added by mistake', async () => {
    const { a, b } = await couple()
    await expect(removePerson(db, a)).rejects.toThrow('yourself')
    await removePerson(db, b)
    expect((await listPeople(db)).map(p => [p.id, p.spouseId])).toEqual([[a, null]])
    await expect(removePerson(db, b)).rejects.toThrow('no longer exists')
  })
  it('refuses someone with records', async () => {
    const { b } = await couple()
    await job(b, 1000)
    await expect(removePerson(db, b)).rejects.toThrow('records')
  })
})
