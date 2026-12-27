import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import { people, personYears } from '../db/schema'
import { fileYear } from '../server/services/filing'
import { addSource } from '../server/services/income'
import { addChild, addTaxpayer, childrenIn, personYear, removePerson, saveChildYear, savePersonYear, updatePerson } from '../server/services/people'
import { yearView } from '../server/services/year'
import { claimantsFor } from '../shared/claimants'
import { marriedSinceProblem, singleSinceMarriage } from '../shared/married-since'
import { RM, emptyTables, testDb } from './db'

let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(() => emptyTables(db))

const TODAY = '2026-12-27'
const facts = { selfIsDisabled: false, isCitizen: true }

/** Someone with a job since 2024 and details saved for 2026 only, as single. */
async function single(): Promise<string> {
  const p = await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })
  await db.update(people).set({ createdAt: new Date('2026-01-01') }).where(eq(people.id, p.id))
  await savePersonYear(db, p.id, 2026, { maritalStatus: 'single', facts })
  await addSource(db, { personId: p.id, kind: 'job', name: 'Employer', startDate: '2024-01-01', endDate: null, monthlySen: RM(8000) })
  return p.id
}
const spouseOf = (id: string, marriedSince?: number) =>
  addTaxpayer(db, { name: 'Bakar', birthDate: '1989-01-01', gender: 'male', spouseOf: id, marriedSince })
const relief = async (id: string, year: number, code: string): Promise<number> => {
  const view = await yearView(db, id, year, TODAY)
  return view.possible.reliefs.flatMap(r => [r, ...r.children]).find(r => r.code === code)?.allowedSen ?? 0
}
const spouseOffered = async (id: string, year: number): Promise<boolean> => {
  const { person } = await yearView(db, id, year, TODAY)
  return claimantsFor(['self', 'spouse'], { maritalStatus: person.maritalStatus, children: [] }).options.includes('spouse')
}

describe('a later year never changes an earlier one', () => {
  it('leaves 2025 and 2024 unanswered when 2026 becomes married', async () => {
    const id = await single()
    await savePersonYear(db, id, 2026, { maritalStatus: 'married' })
    await spouseOf(id)
    for (const year of [2025, 2024]) {
      const view = await yearView(db, id, year, TODAY)
      expect(view.person.maritalStatus).toBeNull()
      expect(view.carriedFrom).toBeNull()
      expect(view.next.kind).not.toBe('checkDetails')
      expect(view.household).toBeNull()
    }
  })
  it('gives no spouse relief in 2025 for an answer about a spouse, and 2024 takes nothing from it', async () => {
    const id = await single()
    await savePersonYear(db, id, 2026, { maritalStatus: 'married' })
    await spouseOf(id)
    const before = (await yearView(db, id, 2025, TODAY)).possible.taxSen
    await savePersonYear(db, id, 2025, { facts: { spouseHasIncome: false } })
    expect(await relief(id, 2025, 'SPOUSE')).toBe(0)
    expect((await yearView(db, id, 2025, TODAY)).possible.taxSen).toBe(before)
    expect((await personYear(db, id, 2025)).maritalStatus).toBeNull()
    expect((await personYear(db, id, 2024)).maritalStatus).toBeNull()
    expect((await personYear(db, id, 2024)).facts.spouseHasIncome).toBeNull()
  })
  it('carries no answer of any kind backward', async () => {
    const id = await single()
    await savePersonYear(db, id, 2026, { facts: { selfIsDisabled: true }, property: { priceSen: RM(400_000) } })
    const earlier = await personYear(db, id, 2025)
    expect(earlier.facts.selfIsDisabled).toBeNull()
    expect(earlier.facts.isCitizen).toBeNull()
    expect(earlier.property.priceSen).toBeNull()
    expect(await relief(id, 2025, 'DISABLED_SELF')).toBe(0)
  })
  it('never asks whether an earlier year is the same as a later one', async () => {
    const id = await single()
    await savePersonYear(db, id, 2026, { maritalStatus: 'divorced' })
    expect((await yearView(db, id, 2025, TODAY)).next).toEqual({ kind: 'question', question: { key: 'maritalStatus' } })
  })
  it('does not take the spouse’s records into a year the person was not married in', async () => {
    const id = await single()
    const spouse = await spouseOf(id, 2026)
    await addSource(db, { personId: spouse.id, kind: 'job', name: 'Other employer', startDate: '2024-01-01', endDate: null, monthlySen: RM(3000) })
    const earlier = await yearView(db, id, 2025, TODAY)
    expect(earlier.person.fromSpouse).toEqual([])
    expect(earlier.person.facts.spouseHasIncome).toBeNull()
    expect((await yearView(db, id, 2026, TODAY)).person.fromSpouse).toContain('spouseHasIncome')
  })
})

describe('single in a later year', () => {
  it('was single in every earlier year: no question, no spouse on a bill, no relief, nothing written', async () => {
    const id = await single()
    for (const year of [2025, 2024]) {
      expect(await personYear(db, id, year)).toMatchObject({ maritalStatus: 'single', maritalFrom: 'later', maritalFromYear: 2026, checkMarriage: false, carriedFrom: null })
      const view = await yearView(db, id, year, TODAY)
      // Their own disability is not carried backward, so that is still asked. The status is not.
      expect(view.next).toEqual({ kind: 'question', question: { key: 'selfIsDisabled' } })
      expect(view.questions.map(q => q.key)).not.toContain('maritalStatus')
      expect(await spouseOffered(id, year)).toBe(false)
      expect(await relief(id, year, 'SPOUSE')).toBe(0)
    }
    expect((await db.select().from(personYears)).map(r => r.year)).toEqual([2026])
  })
  it('takes only the status from the later year, none of its other answers', async () => {
    const id = await single()
    await savePersonYear(db, id, 2026, { facts: { selfIsDisabled: true }, property: { priceSen: RM(400_000) } })
    expect(await personYear(db, id, 2025)).toMatchObject({ maritalStatus: 'single', facts: { selfIsDisabled: null, isCitizen: null }, property: { priceSen: null } })
    expect(await relief(id, 2025, 'DISABLED_SELF')).toBe(0)
  })
  it.each(['married', 'divorced', 'widowed'] as const)('says nothing about an earlier year when the later year is %s', async (status) => {
    const id = await single()
    await savePersonYear(db, id, 2026, { maritalStatus: status })
    for (const year of [2025, 2024]) expect(await personYear(db, id, year)).toMatchObject({ maritalStatus: null, maritalFrom: null, maritalFromYear: null })
    expect((await yearView(db, id, 2025, TODAY)).next).toEqual({ kind: 'question', question: { key: 'maritalStatus' } })
  })
  it('lets a year’s own answer win, and goes by the nearest later year only', async () => {
    const id = await single()
    await savePersonYear(db, id, 2024, { maritalStatus: 'divorced' })
    expect(await personYear(db, id, 2024)).toMatchObject({ maritalStatus: 'divorced', maritalFrom: null })
    // 2025 carries the divorce forward from 2024, which is an answer too.
    expect(await personYear(db, id, 2025)).toMatchObject({ maritalStatus: 'divorced', maritalFrom: null, carriedFrom: 2024 })
    // The nearest later year with a status is 2024, divorced, so 2026 being single says nothing here.
    expect(await personYear(db, id, 2023)).toMatchObject({ maritalStatus: null, maritalFrom: null })
  })
  it('still follows when the year has answers of its own but no status', async () => {
    const id = await single()
    await savePersonYear(db, id, 2025, { facts })
    expect(await personYear(db, id, 2025)).toMatchObject({ maritalStatus: 'single', maritalFrom: 'later', maritalFromYear: 2026, carriedFrom: null })
    const [row] = await db.select().from(personYears).where(eq(personYears.year, 2025))
    expect(row?.maritalStatus).toBeNull()
  })
  it('turns the earlier years unanswered, never married, when the later year becomes married', async () => {
    const id = await single()
    expect((await personYear(db, id, 2025)).maritalStatus).toBe('single')
    await savePersonYear(db, id, 2026, { maritalStatus: 'married' })
    for (const year of [2025, 2024]) expect((await personYear(db, id, year)).maritalStatus).toBeNull()
    expect(await spouseOffered(id, 2025)).toBe(true)
  })
  it('does not go by a later “single” that the year of the marriage overrules', async () => {
    const id = await single()
    await savePersonYear(db, id, 2023, { maritalStatus: 'married' })
    await spouseOf(id, 2025)
    // 2026 still says single in its row, but counts as married. 2024 is single because it is before the marriage.
    expect(await personYear(db, id, 2026)).toMatchObject({ maritalStatus: 'married', maritalFrom: 'marriage' })
    expect(await personYear(db, id, 2024)).toMatchObject({ maritalStatus: 'married', carriedFrom: 2023 })
    expect(await personYear(db, id, 2022)).toMatchObject({ maritalStatus: 'single', maritalFrom: 'marriage', maritalFromYear: 2025 })
  })
  it('is written down when the year is filed, and then never worked out again', async () => {
    const id = await single()
    await fileYear(db, { personId: id, year: 2025, filedOn: '2026-03-01', type: 'separate' }, TODAY)
    await savePersonYear(db, id, 2026, { maritalStatus: 'married' })
    const filed = await yearView(db, id, 2025, TODAY)
    expect(filed.person).toMatchObject({ maritalStatus: 'single', maritalFrom: null })
    expect(filed.filed?.changed).toBe(false)
    expect((await personYear(db, id, 2024)).maritalStatus).toBe('single')
  })
  it('leaves a filed year with no status unanswered', async () => {
    const id = await single()
    await savePersonYear(db, id, 2026, { maritalStatus: 'married' })
    await fileYear(db, { personId: id, year: 2025, filedOn: '2026-03-01', type: 'separate' }, TODAY)
    await savePersonYear(db, id, 2026, { maritalStatus: 'single' })
    expect((await personYear(db, id, 2025)).maritalStatus).toBeNull()
    expect((await yearView(db, id, 2025, TODAY)).filed?.changed).toBe(false)
  })
})

describe('carrying forward', () => {
  it('carries a marriage into the next year, counts it and says where it came from', async () => {
    const id = await single()
    await savePersonYear(db, id, 2026, { maritalStatus: 'married', facts: { spouseHasIncome: false, livedWithSpouseAllYear: true } })
    const next = await yearView(db, id, 2027, '2027-02-01')
    expect(next.person.maritalStatus).toBe('married')
    expect(next.carriedFrom).toBe(2026)
    expect(next.next).toEqual({ kind: 'checkDetails', from: 2026 })
    expect(await relief(id, 2027, 'SPOUSE')).toBe(RM(4000))
  })
  it('records a divorce for one year and carries it on, leaving the year before married', async () => {
    const id = await single()
    await spouseOf(id, 2026)
    await savePersonYear(db, id, 2027, { maritalStatus: 'divorced' })
    expect((await personYear(db, id, 2026)).maritalStatus).toBe('married')
    expect((await personYear(db, id, 2027)).maritalStatus).toBe('divorced')
    expect(await personYear(db, id, 2028)).toMatchObject({ maritalStatus: 'divorced', carriedFrom: 2027 })
  })
})

describe('married since', () => {
  it('is married from that year on and single before, for both, with nothing else typed', async () => {
    const id = await single()
    const spouse = await spouseOf(id, 2026)
    for (const who of [id, spouse.id]) {
      expect(await personYear(db, who, 2027)).toMatchObject({ maritalStatus: 'married', maritalFrom: 'marriage' })
      expect(await personYear(db, who, 2026)).toMatchObject({ maritalStatus: 'married', maritalFrom: 'marriage' })
      expect(await personYear(db, who, 2025)).toMatchObject({ maritalStatus: 'single', maritalFrom: 'marriage' })
      expect(await personYear(db, who, 2024)).toMatchObject({ maritalStatus: 'single', maritalFrom: 'marriage' })
    }
    expect((await yearView(db, id, 2026, TODAY)).person.marriedSince).toBe(2026)
  })
  it('offers “My spouse” from the year of the marriage only', async () => {
    const id = await single()
    await spouseOf(id, 2026)
    expect(await spouseOffered(id, 2026)).toBe(true)
    expect(await spouseOffered(id, 2025)).toBe(false)
    expect((await yearView(db, id, 2025, TODAY)).next).not.toEqual({ kind: 'question', question: { key: 'maritalStatus' } })
  })
  it('gives the spouse relief from that year, and none before', async () => {
    const id = await single()
    await spouseOf(id, 2025)
    for (const year of [2024, 2025, 2026]) await savePersonYear(db, id, year, { facts: { spouseHasIncome: false } })
    expect(await relief(id, 2024, 'SPOUSE')).toBe(0)
    expect(await relief(id, 2025, 'SPOUSE')).toBe(RM(4000))
    expect(await relief(id, 2026, 'SPOUSE')).toBe(RM(4000))
  })
  it('keeps no status of its own in a year, so correcting the year of marriage corrects every year', async () => {
    const id = await single()
    const spouse = await spouseOf(id, 2016)
    await savePersonYear(db, id, 2025, { facts })
    expect((await personYear(db, id, 2025)).maritalStatus).toBe('married')
    await updatePerson(db, spouse.id, { marriedSince: 2026 })
    expect((await personYear(db, id, 2025)).maritalStatus).toBe('single')
    expect((await personYear(db, spouse.id, 2025)).maritalStatus).toBe('single')
    const [me] = await db.select().from(people).where(eq(people.id, id))
    expect(me?.marriedSince).toBe(2026)
  })
  it('says what is wrong with a year of marriage as typed', () => {
    expect(marriedSinceProblem('2026', 2026)).toBeNull()
    expect(marriedSinceProblem('1987', 2026)).toBeNull()
    expect(marriedSinceProblem('2027', 2026)).toBe('2027 has not come yet.')
    for (const typed of ['', '26', '20x6', '1899', '20266', ' 2026']) expect(marriedSinceProblem(typed, 2026)).toBe('Enter the year as four digits, such as 2019.')
  })
  it('knows when “single” cannot be a year’s answer', () => {
    expect(singleSinceMarriage('single', 2026, 2026)).toBe(true)
    expect(singleSinceMarriage('single', 2027, 2026)).toBe(true)
    expect(singleSinceMarriage('single', 2025, 2026)).toBe(false)
    expect(singleSinceMarriage('single', 2026, null)).toBe(false)
    expect(singleSinceMarriage('divorced', 2027, 2026)).toBe(false)
    expect(singleSinceMarriage(undefined, 2027, 2026)).toBe(false)
  })
  it('refuses a year of marriage that has not come yet', async () => {
    const id = await single()
    await expect(spouseOf(id, 2099)).rejects.toThrow('2099 has not come yet.')
    const spouse = await spouseOf(id, 2026)
    await expect(updatePerson(db, spouse.id, { marriedSince: 2099 })).rejects.toThrow('2099 has not come yet.')
    expect((await personYear(db, id, 2026)).maritalStatus).toBe('married')
  })
  it('refuses a year of marriage for someone without a spouse', async () => {
    const id = await single()
    await expect(updatePerson(db, id, { marriedSince: 2026 })).rejects.toThrow('spouse')
  })
  it('refuses “single” for a year after the marriage, and says what to do', async () => {
    const id = await single()
    await spouseOf(id, 2026)
    await expect(savePersonYear(db, id, 2027, { maritalStatus: 'single' })).rejects.toThrow('You married in 2026. Choose Divorced or Widowed, or change the year in Settings.')
    await savePersonYear(db, id, 2025, { maritalStatus: 'single' })
  })
  it('keeps a year’s own answer of married before the marriage, and asks to check it', async () => {
    const id = await single()
    await savePersonYear(db, id, 2025, { maritalStatus: 'married' })
    expect((await personYear(db, id, 2025)).checkMarriage).toBe(false)
    await spouseOf(id, 2026)
    expect(await personYear(db, id, 2025)).toMatchObject({ maritalStatus: 'married', maritalFrom: null, checkMarriage: true })
    expect((await personYear(db, id, 2026)).checkMarriage).toBe(false)
    expect((await personYear(db, id, 2024)).checkMarriage).toBe(false)
  })
  it('never changes a filed year', async () => {
    const id = await single()
    await savePersonYear(db, id, 2025, { maritalStatus: 'single', facts })
    await fileYear(db, { personId: id, year: 2025, filedOn: '2026-03-01', type: 'separate' }, TODAY)
    await spouseOf(id, 2025)
    const filed = await yearView(db, id, 2025, TODAY)
    expect(filed.person).toMatchObject({ maritalStatus: 'single', checkMarriage: true })
    expect(filed.filed?.changed).toBe(false)
    expect((await personYear(db, id, 2026)).maritalStatus).toBe('married')
  })
  it('keeps what was worked out when a year is filed, even if the year of marriage is changed later', async () => {
    const id = await single()
    const spouse = await spouseOf(id, 2025)
    await fileYear(db, { personId: id, year: 2025, filedOn: '2026-03-01', type: 'separate' }, TODAY)
    await updatePerson(db, spouse.id, { marriedSince: 2026 })
    const filed = await yearView(db, id, 2025, TODAY)
    expect(filed.person).toMatchObject({ maritalStatus: 'married', checkMarriage: true })
    expect(filed.filed?.changed).toBe(false)
  })
  it('takes “single” in a year since the marriage as married, without rewriting it', async () => {
    const id = await single()
    await spouseOf(id, 2026)
    expect((await personYear(db, id, 2026)).maritalStatus).toBe('married')
    const [row] = await db.select().from(personYears).where(eq(personYears.personId, id))
    expect(row?.maritalStatus).toBe('single')
  })
  it('lets a marriage after a divorce count again', async () => {
    const id = await single()
    await savePersonYear(db, id, 2024, { maritalStatus: 'divorced' })
    await spouseOf(id, 2026)
    expect((await personYear(db, id, 2025)).maritalStatus).toBe('divorced')
    expect((await personYear(db, id, 2027)).maritalStatus).toBe('married')
  })
})

describe('marking a year as filed', () => {
  const file = (personId: string, year: number, more: { detailsSame?: boolean, type?: 'separate' | 'joint' | 'jointWithSpouse' } = {}) =>
    fileYear(db, { personId, year, filedOn: '2026-03-01', type: 'separate', ...more }, TODAY)

  it('asks first when the year’s details were carried and never checked', async () => {
    const id = await single()
    await savePersonYear(db, id, 2024, { maritalStatus: 'single', facts })
    expect((await yearView(db, id, 2025, TODAY)).carriedFrom).toBe(2024)
    await expect(file(id, 2025)).rejects.toThrow('Your details for 2025 were carried from 2024. Check them first.')
    expect((await yearView(db, id, 2025, TODAY)).filed).toBeNull()
    await file(id, 2025, { detailsSame: true })
    const filed = await yearView(db, id, 2025, TODAY)
    expect(filed.filed?.changed).toBe(false)
    expect(filed.carriedFrom).toBeNull()
  })
  it('does not ask for a year with details of its own, or one whose status only follows', async () => {
    const id = await single()
    await file(id, 2025)
    expect((await yearView(db, id, 2025, TODAY)).filed).not.toBeNull()
  })
  it('refuses a joint return while the spouse’s details are unchecked, and says whose', async () => {
    const id = await single()
    const spouse = await spouseOf(id, 2020)
    await addSource(db, { personId: spouse.id, kind: 'job', name: 'Other employer', startDate: '2024-01-01', endDate: null, monthlySen: RM(3000) })
    await savePersonYear(db, id, 2025, { facts: { ...facts, livedWithSpouseAllYear: true } })
    await savePersonYear(db, spouse.id, 2024, { facts: { ...facts, livedWithSpouseAllYear: true } })
    await expect(file(id, 2025, { type: 'joint', detailsSame: true })).rejects.toThrow('Bakar’s details for 2025 were carried from 2024. Choose their name and check them first.')
    await expect(file(id, 2025, { type: 'jointWithSpouse', detailsSame: true })).rejects.toThrow('Bakar’s details for 2025 were carried from 2024. Choose their name and check them first.')
    expect((await yearView(db, id, 2025, TODAY)).filed).toBeNull()
    await savePersonYear(db, spouse.id, 2025, {})
    await file(id, 2025, { type: 'jointWithSpouse' })
    expect((await yearView(db, spouse.id, 2025, TODAY)).filed?.type).toBe('joint')
  })
})

it('forgets the year of the marriage when the spouse is removed', async () => {
  const id = await single()
  const spouse = await spouseOf(id, 2026)
  await removePerson(db, spouse.id)
  expect(await personYear(db, id, 2027)).toMatchObject({ maritalStatus: 'single', maritalFrom: null, carriedFrom: 2026 })
})

describe('children', () => {
  it('a child born in 2026 is not in 2025, and gives no relief there', async () => {
    const id = await single()
    await addChild(db, { name: 'Kid', birthDate: '2026-03-01', claimedBy: id })
    expect(await childrenIn(db, 2025)).toEqual([])
    expect(await relief(id, 2025, 'CHILD_UNDER_18')).toBe(0)
    expect((await yearView(db, id, 2025, TODAY)).children).toEqual([])
    expect(await relief(id, 2026, 'CHILD_UNDER_18')).toBe(RM(2000))
  })
  it('does not carry a child’s answers into an earlier year, but keeps who claims the child', async () => {
    const id = await single()
    const child = await addChild(db, { name: 'Kid', birthDate: '2024-03-01', claimedBy: id })
    await saveChildYear(db, child.id, 2024, { isDisabled: true })
    await updatePerson(db, child.id, { birthDate: '2020-03-01' })
    const [earlier] = await childrenIn(db, 2022)
    expect(earlier).toMatchObject({ isDisabled: false, shares: { [id]: 100 } })
    expect((await childrenIn(db, 2025))[0]?.isDisabled).toBe(true)
  })
  it('does not count a child of the spouse in a year before the marriage', async () => {
    const id = await single()
    const spouse = await spouseOf(id, 2026)
    await addChild(db, { name: 'Kid', birthDate: '2020-03-01', claimedBy: spouse.id })
    expect(await relief(id, 2025, 'CHILD_UNDER_18')).toBe(0)
    expect(await relief(spouse.id, 2025, 'CHILD_UNDER_18')).toBe(RM(2000))
  })
})
