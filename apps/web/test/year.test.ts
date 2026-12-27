import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { eq } from 'drizzle-orm'
import { claims, people } from '../db/schema'
import { addClaim, confirmClaim, updateClaim } from '../server/services/claims'
import { fileYear } from '../server/services/filing'
import { addEvent, addSource, setSourceYear, updateSource } from '../server/services/income'
import { addChild, addTaxpayer, removePerson, savePersonYear, updatePerson, savePriorClaims } from '../server/services/people'
import { defaultYear, yearView } from '../server/services/year'
import { confirmStep } from '../app/utils/records'
import { RM, emptyTables, testDb } from './db'

let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(() => emptyTables(db))

const TODAY = '2026-12-25'

async function single(name = 'Aina'): Promise<string> {
  const p = await addTaxpayer(db, { name, birthDate: '1990-05-01', gender: 'female' })
  await savePersonYear(db, p.id, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
  return p.id
}
/** "You" is whoever was added first. A child added in the same instant can tie with the person, and then cannot be removed. */
async function addedLater(claimedBy: string): Promise<{ id: string }> {
  const child = await addChild(db, { name: 'Lee', birthDate: '2025-01-01', claimedBy })
  await db.update(people).set({ createdAt: new Date(Date.now() + 60_000) }).where(eq(people.id, child.id))
  return child
}
const job = (personId: string, name: string, startDate: string, monthly: number | null, endDate: string | null = null) =>
  addSource(db, { personId, kind: 'job', name, startDate, endDate, monthlySen: monthly === null ? null : RM(monthly) })

describe('a year with several incomes', () => {
  it('adds two jobs, a job change, a bonus, a raise and side income', async () => {
    const id = await single()
    await job(id, 'Old employer', '2024-01-01', 5000, '2026-06-30')
    const next = await job(id, 'New employer', '2026-07-01', 6000)
    await job(id, 'Weekend job', '2026-01-01', 1000)
    await addEvent(db, next.id, { kind: 'rate', date: '2026-10-01', amountSen: RM(7000) })
    await addEvent(db, next.id, { kind: 'bonus', date: '2026-12-01', amountSen: RM(2000) })
    await addEvent(db, next.id, { kind: 'bonus', date: '2027-01-01', amountSen: RM(9999) })
    await addSource(db, { personId: id, kind: 'side', name: 'Design work', startDate: '2026-03-01', isRegular: true, isBusiness: true, year: 2026, totalSen: RM(4000) })
    const view = await yearView(db, id, 2026, TODAY)
    // 30,000 + 18,000 + 21,000 + 12,000 + 2,000 + 4,000
    expect(view.confirmed.incomeSen).toBe(RM(87_000))
    expect(view.form).toBe('B')
    expect(view.due).toBe('2027-06-30')
    expect(view.sources.map(s => s.sen)).toEqual([RM(30_000), RM(12_000), RM(4_000), RM(41_000)])
    expect((await yearView(db, id, 2027, TODAY)).sources.find(s => s.name === 'New employer')?.sen).toBe(RM(84_000 + 9999))
  })

  it('uses the EA figure instead of the estimate, with tax and EPF already taken', async () => {
    const id = await single()
    const j = await job(id, 'Employer', '2026-01-01', 5000)
    await setSourceYear(db, j.id, 2026, { totalSen: RM(61_000), pcbSen: RM(3000), epfSen: RM(6600), socsoSen: RM(300) })
    const view = await yearView(db, id, 2026, '2027-03-01')
    expect(view.confirmed.incomeSen).toBe(RM(61_000))
    expect(view.confirmed.reliefSen).toBe(RM(9000 + 4000 + 300))
    expect(view.balance).toEqual({ lowSen: view.confirmed.taxSen - RM(3000), highSen: view.confirmed.taxSen - RM(3000) })
    expect(view.missingPcb).toEqual([])
    expect(view.missingEa).toEqual([])
    expect(view.suggested).toEqual([])
  })

  it('counts the EPF and SOCSO still expected when working out a refund', async () => {
    const id = await single()
    const j = await job(id, 'Employer', '2026-01-01', 8200)
    await setSourceYear(db, j.id, 2026, { pcbSen: RM(7000) })
    const view = await yearView(db, id, 2026, TODAY)
    expect(view.balance).toEqual({ lowSen: view.possible.taxSen - RM(7000), highSen: view.confirmed.taxSen - RM(7000) })
    expect(view.balance!.lowSen).toBeLessThan(0)
    expect(view.balance!.highSen).toBeGreaterThan(0)
  })

  it('says how much tax comes from income no tax is taken from', async () => {
    const id = await single()
    await job(id, 'Employer', '2026-01-01', 7000)
    expect((await yearView(db, id, 2026, TODAY)).asideSen).toBe(0)
    await addSource(db, { personId: id, kind: 'side', name: 'Design work', startDate: '2026-03-01', isRegular: true, isBusiness: true, year: 2026, totalSen: RM(6000) })
    await addSource(db, { personId: id, kind: 'other', name: 'Rent', startDate: '2026-03-01', year: 2026, totalSen: RM(4000) })
    // 75,000 is taxed at 4,650 and 85,000 at 6,550.
    expect((await yearView(db, id, 2026, TODAY)).asideSen).toBe(RM(1900))
  })

  it('takes a loss from regular work off pay, but not a loss from one-off work', async () => {
    const id = await single()
    await job(id, 'Employer', '2026-01-01', 7000)
    const before = (await yearView(db, id, 2026, TODAY)).confirmed.taxSen
    const spent = (name: string, isRegular: boolean) => addSource(db, {
      personId: id, kind: 'side', name, startDate: '2026-03-01', isRegular, isBusiness: isRegular || null,
      entries: [{ kind: 'paid', date: '2026-03-01', amountSen: RM(1000) }, { kind: 'cost', date: '2026-03-02', amountSen: RM(11000) }],
    })
    await spent('One wedding', false)
    expect((await yearView(db, id, 2026, TODAY)).confirmed.taxSen).toBe(before)
    await spent('Design work', true)
    const view = await yearView(db, id, 2026, TODAY)
    expect(view.confirmed.lossSen).toBe(RM(10000))
    // 75,000 is taxed at 4,650 and 65,000 at 3,150.
    expect([before, view.confirmed.taxSen]).toEqual([RM(4650), RM(3150)])
    expect(view.form).toBe('B')
    expect(view.asideSen).toBe(0)
  })

  it('names the job whose monthly tax deductions are missing', async () => {
    const id = await single()
    const old = await job(id, 'Old employer', '2026-01-01', 5000, '2026-06-30')
    await setSourceYear(db, old.id, 2026, { pcbSen: RM(900) })
    await job(id, 'New employer', '2026-07-01', 6000)
    const view = await yearView(db, id, 2026, TODAY)
    expect(view.balance).toBeNull()
    expect(view.missingPcb.map(s => s.name)).toEqual(['New employer'])
  })

  it('names jobs still waiting for an EA form only after the year ends', async () => {
    const id = await single()
    await job(id, 'Employer', '2026-01-01', 5000)
    expect((await yearView(db, id, 2026, TODAY)).missingEa).toEqual([])
    expect((await yearView(db, id, 2026, '2027-01-01')).missingEa.map(s => s.name)).toEqual(['Employer'])
  })

  it('asks for pay it does not have and never treats it as zero without saying so', async () => {
    const id = await single()
    await job(id, 'Employer', '2026-01-01', null)
    const view = await yearView(db, id, 2026, TODAY)
    expect(view.sources[0]?.basis).toBe('unknown')
    expect(view.next.kind).toBe('payMissing')
  })

  it('refuses dates that cannot be right', async () => {
    const id = await single()
    await expect(job(id, 'X', '2026-05-01', 1, '2026-04-01')).rejects.toThrow('before')
    const j = await job(id, 'X', '2026-05-01', 1000, '2026-08-01')
    await expect(addEvent(db, j.id, { kind: 'rate', date: '2026-04-01', amountSen: 1 })).rejects.toThrow()
    await expect(updateSource(db, j.id, { endDate: '2026-01-01' })).rejects.toThrow('before')
  })

  it('replaces a pay rate entered twice for one date', async () => {
    const id = await single()
    const j = await job(id, 'X', '2026-01-01', 1000)
    await addEvent(db, j.id, { kind: 'rate', date: '2026-01-01', amountSen: RM(2000) })
    expect((await yearView(db, id, 2026, TODAY)).confirmed.incomeSen).toBe(RM(24_000))
  })
})

describe('who a claim was for', () => {
  const suggest = (personId: string, year = 2026, code = 'LIFESTYLE') =>
    addClaim(db, { personId, year, code, amountSen: RM(120), claimant: null, status: 'suggested' })

  it('uses the person’s status in the year of the bill, even with a linked spouse', async () => {
    const personId = await single()
    await savePersonYear(db, personId, 2025, { maritalStatus: 'single' })
    await addTaxpayer(db, { name: 'Farid', spouseOf: personId, marriedSince: 2026, gender: null, birthDate: null })
    // Nothing is saved on a suggestion ahead of the question. The year it is in decides what is shown.
    const shown = async (year: number, code?: string) => {
      const { id, claimant } = await suggest(personId, year, code)
      expect(claimant).toBeNull()
      return (await yearView(db, personId, year, TODAY)).claims.find(c => c.id === id)?.claimant
    }
    expect(await shown(2025)).toBe('self')
    expect(await shown(2026)).toBeNull()
    expect(await shown(2026, 'EDUCATION_SELF')).toBe('self')
    expect((await yearView(db, personId, 2025, TODAY)).questions).not.toContainEqual({ key: 'claimant' })
  })

  it('resolves a previously unanswered suggestion on display and on Confirm', async () => {
    const personId = await single()
    await savePersonYear(db, personId, 2026, { maritalStatus: 'married' })
    const row = await suggest(personId)
    expect(row.claimant).toBeNull()
    await savePersonYear(db, personId, 2026, { maritalStatus: 'single' })
    const view = await yearView(db, personId, 2026, TODAY)
    expect(view.questions).not.toContainEqual({ key: 'claimant' })
    expect(confirmStep(view.claims[0]!)).toBe('confirm')
    await confirmClaim(db, row.id)
    expect(await db.select().from(claims)).toMatchObject([{ claimant: 'self', status: 'confirmed' }])
  })

  it('keeps the saved spouse when the year changes to single and stops both confirmation paths', async () => {
    const personId = await single()
    await savePersonYear(db, personId, 2026, { maritalStatus: 'married' })
    const row = await addClaim(db, { personId, year: 2026, code: 'LIFESTYLE', amountSen: RM(120), claimant: 'spouse', status: 'suggested' })
    await savePersonYear(db, personId, 2026, { maritalStatus: 'single' })
    const view = await yearView(db, personId, 2026, TODAY)
    const claim = view.claims[0]!
    expect(claim).toMatchObject({ claimant: 'spouse', unmet: 'you are married' })
    expect(view.possible.claims[0]?.status).toBe('ineligible')
    expect(confirmStep(claim)).toBe('ask')
    // The list holds it back with the answers that still fit, and never ticks it.
    expect(view.suggestions).toMatchObject([{ id: claim.id, group: 'check', hold: 'who', ticked: false, answers: [{ claimant: 'self', childId: null, name: null }] }])
    await expect(confirmClaim(db, row.id)).rejects.toMatchObject({ statusCode: 409 })
    await updateClaim(db, row.id, { note: 'Keep the answer' })
    expect(await db.select().from(claims)).toMatchObject([{ claimant: 'spouse' }])
  })

  it('leaves a confirmed child claim out if the child is no longer present that year', async () => {
    const personId = await single()
    const child = await addChild(db, { name: 'Lee', birthDate: '2025-01-01', claimedBy: personId })
    await addClaim(db, { personId, year: 2026, code: 'LIFESTYLE', amountSen: RM(120), claimant: 'child', childId: child.id, status: 'confirmed' })
    await updatePerson(db, child.id, { birthDate: '2027-01-01' })
    const view = await yearView(db, personId, 2026, TODAY)
    expect(view.claims[0]).toMatchObject({ claimant: 'child', childId: child.id, unmet: 'the child is in your household that year' })
    expect(view.confirmed.claims[0]?.status).toBe('ineligible')
    expect(view.confirmed.reliefSen).toBe(RM(9000))
  })

  it('keeps an older unnamed child answer after the child is removed', async () => {
    const personId = await single()
    const child = await addedLater(personId)
    await db.insert(claims).values({ personId, year: 2026, code: 'LIFESTYLE', amountSen: RM(120), claimant: 'child', status: 'confirmed' })
    await removePerson(db, child.id)
    const view = await yearView(db, personId, 2026, TODAY)
    expect(view.claims[0]).toMatchObject({ claimant: 'child', childId: null, claimantProblem: 'This child is not in your household that year.' })
    expect(view.confirmed.claims[0]?.status).toBe('ineligible')
  })

  it('explains a child-only suggestion instead of asking an empty question, then uses the only child', async () => {
    const personId = await single()
    const child = await addedLater(personId)
    await removePerson(db, child.id)
    const employer = await job(personId, 'Employer', '2026-01-01', 8000)
    await setSourceYear(db, employer.id, 2026, { totalSen: RM(96_000), epfSen: RM(10_000), socsoSen: RM(350) })
    const row = await suggest(personId, 2026, 'CHILDCARE_NURSERY')
    const view = await yearView(db, personId, 2026, TODAY)
    expect(view.claims[0]?.claimantProblem).toBe('This relief is for a child. Add your child in Settings.')
    expect(view.possible.claims.find(c => c.id === row.id)?.status).toBe('ineligible')
    expect(view.questions.some(q => ['claimant', 'dependent'].includes(q.key))).toBe(false)
    // It cannot be confirmed, so it does not hold Home back from the next step.
    expect(view.next.kind).not.toBe('confirmClaims')
    await expect(confirmClaim(db, row.id)).rejects.toMatchObject({ statusCode: 409 })
    const added = await addChild(db, { name: 'Mei', birthDate: '2024-01-01', claimedBy: personId })
    expect((await yearView(db, personId, 2026, TODAY)).next).toEqual({ kind: 'confirmClaims', count: 1 })
    await confirmClaim(db, row.id)
    expect(await db.select().from(claims)).toMatchObject([{ claimant: 'child', childId: added.id }])
  })
})

describe('claims', () => {
  it('moves only the possible figure until a claim is confirmed', async () => {
    const id = await single()
    const j = await job(id, 'Employer', '2026-01-01', 8000)
    await setSourceYear(db, j.id, 2026, { totalSen: RM(96_000), epfSen: RM(10_000), socsoSen: RM(350) })
    const before = await yearView(db, id, 2026, TODAY)
    const c = await addClaim(db, { personId: id, year: 2026, code: 'LIFESTYLE', amountSen: RM(1000), claimant: 'self', status: 'suggested' })
    const during = await yearView(db, id, 2026, TODAY)
    expect(during.confirmed.taxSen).toBe(before.confirmed.taxSen)
    expect(during.possible.taxSen).toBeLessThan(before.confirmed.taxSen)
    expect(during.next.kind).toBe('confirmClaims')
    await confirmClaim(db, c.id)
    const after = await yearView(db, id, 2026, TODAY)
    expect(after.confirmed.taxSen).toBe(during.possible.taxSen)
  })

  it('suggests EPF and SOCSO from pay until the real figures are known', async () => {
    const id = await single()
    const j = await job(id, 'Employer', '2026-01-01', 3000)
    const view = await yearView(db, id, 2026, TODAY)
    expect(view.confirmed.reliefSen).toBe(RM(9000))
    expect(view.possible.reliefSen).toBe(RM(9000 + 3960 + 252))
    await addClaim(db, { personId: id, year: 2026, code: 'EPF_CONTRIBUTION', amountSen: RM(3000), claimant: 'self', status: 'confirmed' })
    expect((await yearView(db, id, 2026, TODAY)).possible.reliefSen).toBe(RM(9000 + 3000 + 252))
    await setSourceYear(db, j.id, 2026, { totalSen: RM(36_000), epfSen: RM(3960) })
    expect((await yearView(db, id, 2026, TODAY)).confirmed.reliefSen).toBe(RM(9000 + 3000))
  })

  it('refuses a relief the year does not have, and automatic ones', async () => {
    const id = await single()
    const add = (year: number, code: string) => addClaim(db, { personId: id, year, code, amountSen: 100, claimant: 'self', status: 'confirmed' })
    await expect(add(2025, 'TOURISM')).rejects.toThrow()
    await expect(add(2026, 'SELF_AND_DEPENDENTS')).rejects.toThrow()
    await expect(add(2026, 'NOPE')).rejects.toThrow()
    await expect(add(2026, 'ZAKAT')).resolves.toBeTruthy()
  })

  it('asks about earlier claims once, and remembers what this app recorded', async () => {
    const p = await addTaxpayer(db, { name: 'Mei', birthDate: '1992-01-01', gender: 'female' })
    await savePersonYear(db, p.id, 2026, { maritalStatus: 'married', facts: { selfIsDisabled: false } })
    const child = await addChild(db, { name: 'Lee', birthDate: '2025-06-01', claimedBy: p.id })
    await job(p.id, 'Employer', '2026-01-01', 9000)
    const add = (year: number) => addClaim(db, { personId: p.id, year, code: 'BREASTFEEDING', amountSen: RM(500), claimant: 'child', childId: child.id, status: 'confirmed' })
    const c = await add(2026)
    const first = await yearView(db, p.id, 2026, TODAY)
    expect(first.confirmed.claims.find(x => x.id === c.id)?.status).toBe('needsInfo')
    await savePriorClaims(db, p.id, 'BREASTFEEDING', [])
    expect((await yearView(db, p.id, 2026, TODAY)).confirmed.claims.find(x => x.id === c.id)?.status).toBe('counted')
    await add(2025)
    expect((await yearView(db, p.id, 2026, TODAY)).confirmed.claims.find(x => x.id === c.id)?.status).toBe('ineligible')
    const why = async (id: string) => (await yearView(db, p.id, 2026, TODAY)).claims.find(x => x.id === id)?.unmet
    expect(await why(c.id)).toBe('it is claimed at most once every 2 years')
    expect(await why((await addClaim(db, { personId: p.id, year: 2026, code: 'ZAKAT', amountSen: RM(50), claimant: 'self', childId: null, status: 'confirmed' })).id)).toBeNull()
  })

  it('says that only two trips in a lifetime get the departure levy back', async () => {
    const id = await single()
    const trip = await addClaim(db, { personId: id, year: 2026, code: 'TRAVEL_LEVY', amountSen: RM(50), claimant: 'self', childId: null, status: 'confirmed' })
    const why = async () => (await yearView(db, id, 2026, TODAY)).claims.find(x => x.id === trip.id)?.unmet
    await savePriorClaims(db, id, 'TRAVEL_LEVY', [2019])
    expect(await why()).toBeNull()
    await savePriorClaims(db, id, 'TRAVEL_LEVY', [2019, 2023])
    expect(await why()).toBe('it is for one of your first two trips')
  })
})

describe('children and carried answers', () => {
  it('asks about study in the year a child turns 19, instead of carrying the old answer', async () => {
    const id = await single()
    await job(id, 'Employer', '2020-01-01', 9000)
    await addChild(db, { name: 'Kid', birthDate: '2008-03-01', claimedBy: id })
    const relief = async (year: number) => (await yearView(db, id, year, TODAY)).confirmed.reliefs
    expect((await relief(2026)).find(r => r.code === 'CHILD_UNDER_18')?.allowedSen).toBe(RM(2000))
    const later = await relief(2027)
    expect(later.find(r => r.code === 'CHILD_UNDER_18')?.allowedSen).toBe(0)
    expect(later.find(r => r.code === 'CHILD_TERTIARY')?.status).toBe('needsInfo')
  })
  it('does not ask about marriage or income for a young child', async () => {
    const id = await single()
    await job(id, 'Employer', '2026-01-01', 9000)
    await addChild(db, { name: 'Kid', birthDate: '2020-03-01', claimedBy: id })
    const view = await yearView(db, id, 2026, TODAY)
    expect(view.questions.some(q => q.key === 'isMarried' || q.key === 'incomeExceedsRelief')).toBe(false)
  })
  it('carries last year’s answers forward and says so', async () => {
    const id = await single()
    await job(id, 'Employer', '2026-01-01', 9000)
    expect((await yearView(db, id, 2026, TODAY)).carriedFrom).toBeNull()
    const next = await yearView(db, id, 2027, '2027-02-01')
    expect(next.carriedFrom).toBe(2026)
    expect(next.person.maritalStatus).toBe('single')
  })
})

describe('couples', () => {
  async function couple() {
    const a = await addTaxpayer(db, { name: 'A', birthDate: '1988-01-01', gender: 'male' })
    const b = await addTaxpayer(db, { name: 'B', birthDate: '1989-01-01', gender: 'female', spouseOf: a.id })
    for (const id of [a.id, b.id]) await savePersonYear(db, id, 2026, { maritalStatus: 'married', facts: { selfIsDisabled: false, livedWithSpouseAllYear: true, isCitizen: true } })
    return { a: a.id, b: b.id }
  }
  it('works out that a tracked spouse has income, and moves a child to whoever saves more', async () => {
    const { a, b } = await couple()
    await job(a, 'JA', '2026-01-01', 4000)
    await job(b, 'JB', '2026-01-01', 20_000)
    const child = await addChild(db, { name: 'Kid', birthDate: '2018-01-01', claimedBy: a })
    const view = await yearView(db, a, 2026, TODAY)
    expect(view.confirmed.reliefs.find(r => r.code === 'SPOUSE_ALIMONY')?.allowedSen).toBe(0)
    expect(view.household?.moveChildren).toEqual([{ childId: child.id, to: b }])
    expect(view.household?.savingSen).toBeGreaterThan(0)
  })
  it('files jointly for both people at once', async () => {
    const { a, b } = await couple()
    await job(a, 'JA', '2026-01-01', 1000)
    await job(b, 'JB', '2026-01-01', 9000)
    await fileYear(db, { personId: b, year: 2026, filedOn: '2027-03-01', type: 'joint' }, '2027-03-02')
    const main = await yearView(db, b, 2026, '2027-03-02')
    const other = await yearView(db, a, 2026, '2027-03-02')
    expect(main.filed?.type).toBe('joint')
    expect(main.filed?.taxSen).toBeGreaterThan(0)
    expect(other.filed).toMatchObject({ type: 'jointWithSpouse', taxSen: 0 })
  })
})

describe('filing', () => {
  it('freezes the figures, reports later changes, and keeps every version', async () => {
    const id = await single()
    const j = await job(id, 'Employer', '2026-01-01', 8000)
    const c = await addClaim(db, { personId: id, year: 2026, code: 'LIFESTYLE', amountSen: RM(1000), claimant: 'self', status: 'confirmed' })
    await fileYear(db, { personId: id, year: 2026, filedOn: '2027-03-01', type: 'separate' }, '2027-03-02')
    const filed = await yearView(db, id, 2026, '2027-03-02')
    expect(filed.filed).toMatchObject({ version: 1, changed: false, taxSen: filed.confirmed.taxSen })
    expect(filed.next.kind).toBe('done')

    await updateClaim(db, c.id, { amountSen: RM(2000) })
    const edited = await yearView(db, id, 2026, '2027-03-02')
    expect(edited.filed?.changed).toBe(true)
    expect(edited.filed?.taxSen).toBe(filed.confirmed.taxSen)
    expect(edited.confirmed.taxSen).toBeLessThan(filed.confirmed.taxSen)

    await setSourceYear(db, j.id, 2026, { totalSen: RM(99_000) })
    await fileYear(db, { personId: id, year: 2026, filedOn: '2027-04-01', type: 'separate' }, '2027-04-02')
    expect((await yearView(db, id, 2026, '2027-04-02')).filed).toMatchObject({ version: 2, changed: false })
  })
  it('refuses to file a year that has not ended, a future date, and rules that are not law', async () => {
    const id = await single()
    await job(id, 'Employer', '2026-01-01', 8000)
    const file = (year: number, filedOn: string, today: string) => fileYear(db, { personId: id, year, filedOn, type: 'separate' }, today)
    await expect(file(2026, '2026-12-25', TODAY)).rejects.toThrow('ended')
    await expect(file(2026, '2027-05-01', '2027-04-01')).rejects.toThrow('future')
    await expect(file(2027, '2028-03-01', '2028-03-02')).rejects.toThrow('law')
  })
})

describe('which year opens first', () => {
  it('stays on last year until it is filed or the season ends', async () => {
    const id = await single()
    await job(id, 'Employer', '2026-01-01', 8000)
    expect(await defaultYear(db, id, TODAY)).toBe(2026)
    expect(await defaultYear(db, id, '2027-03-01')).toBe(2026)
    expect(await defaultYear(db, id, '2027-07-16')).toBe(2027)
    await fileYear(db, { personId: id, year: 2026, filedOn: '2027-03-01', type: 'separate' }, '2027-03-01')
    expect(await defaultYear(db, id, '2027-03-02')).toBe(2027)
  })
  it('opens for someone with nothing recorded', async () => {
    const p = await addTaxpayer(db, { name: 'New', birthDate: null, gender: null })
    const view = await yearView(db, p.id, 2026, TODAY)
    expect(view.next.kind).toBe('addIncome')
    expect(view.confirmed.taxSen).toBe(0)
  })
})

it('claims stay with the person who made them', async () => {
  const id = await single()
  const other = await single('Other')
  await addClaim(db, { personId: id, year: 2026, code: 'ZAKAT', amountSen: 100, claimant: 'self', status: 'confirmed' })
  expect((await yearView(db, other, 2026, TODAY)).claims).toEqual([])
  expect(await db.select().from(claims)).toHaveLength(1)
})
