import { assess } from '@relio/tax-engine'
import { rulesFor } from '@relio/tax-rules'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { documents } from '../db/schema'
import { addClaim } from '../server/services/claims'
import { fileYear } from '../server/services/filing'
import { addSource } from '../server/services/income'
import { addChild, addTaxpayer, saveChildYear, savePersonYear } from '../server/services/people'
import { prepare, yearView } from '../server/services/year'
import { savingsFor } from '../server/services/year-savings'
import { ringgit } from '../shared/checks'
import { MIN_SAVING_SEN, MOST_IDEAS, savingRows, savingsTotal, type Idea, type IdeaKind } from '../shared/savings'
import { oftenPaid, savings } from '../shared/year-end'
import { RM, emptyTables, testDb } from './db'

const TODAY = '2026-12-10'
const facts = { selfIsDisabled: false, isCitizen: true }
const together = { ...facts, livedWithSpouseAllYear: true }
const sp = '\u00A0'

let db: Db
let aina: string
let n = 0

beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  aina = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  await savePersonYear(db, aina, 2026, { maritalStatus: 'single', facts })
})

const job = (monthly: number, personId = aina, name = 'Acme') => addSource(db, { personId, kind: 'job', name, startDate: '2024-01-01', monthlySen: RM(monthly) })
const claim = (code: string, amount: number, over: Partial<Parameters<typeof addClaim>[1]> = {}) =>
  addClaim(db, { personId: aina, year: 2026, code, amountSen: RM(amount), claimant: null, status: 'confirmed', ...over })
const ideasFor = async (year = 2026, today = TODAY) => savingsFor(db, aina, year, today)
const of = (ideas: Idea[], kind: IdeaKind): Idea[] => ideas.filter(i => i.kind === kind)
async function marry(monthly: number | null): Promise<string> {
  const badrul = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1988-05-01', gender: 'male', spouseOf: aina, marriedSince: 2020 })).id
  await savePersonYear(db, aina, 2026, { maritalStatus: 'married', facts: together })
  await savePersonYear(db, badrul, 2026, { maritalStatus: 'married', facts: together })
  if (monthly) await job(monthly, badrul, 'Bina Jaya')
  return badrul
}

describe('ways to pay less tax', () => {
  it('works out, for someone single, what each relief with room would save, to the sen', async () => {
    await job(7000)
    const { ideas, overlap, togetherSen, notes } = await ideasFor()
    // RM 84,000 less RM 9,000 for herself, EPF RM 4,000 and SOCSO RM 350 leaves RM 70,650 chargeable: RM 650 of it at 19%, the rest at 11%.
    const prs = ideas.find(i => i.title === 'Private retirement scheme')
    expect(prs).toEqual({
      kind: 'topUp', title: 'Private retirement scheme', savesSen: RM(650 * 0.19 + 2350 * 0.11),
      detail: `RM${sp}3,000 more counts if you put it in by 31 Dec 2026. Mostly locked until you are 55.`,
      needs: `Put in up to RM${sp}3,000`, needsSen: RM(3000), by: '2026-12-31', action: { label: 'Add it as a claim', to: '/add?change=claim&relief=PRS_ANNUITY' },
    })
    expect(prs?.savesSen).toBe(RM(382))
    expect(of(ideas, 'roomLeft').find(i => i.title === 'Gym or sports')).toMatchObject({
      savesSen: RM(650 * 0.19 + 350 * 0.11), needsSen: RM(1000), by: '2026-12-31',
      detail: `RM${sp}1,000 more counts under Sports and gym if you pay it by 31 Dec 2026.`, needs: `Spend up to RM${sp}1,000 and keep the receipt`,
    })
    // Most saved first, nothing trivial, and no more than fit a card.
    expect(ideas.map(i => i.savesSen)).toEqual([...ideas.map(i => i.savesSen)].sort((a, b) => b - a))
    expect(ideas.every(i => i.savesSen >= MIN_SAVING_SEN)).toBe(true)
    expect(ideas.length).toBeLessThanOrEqual(MOST_IDEAS)
    expect(ideas.every(i => i.title.split(' ').length <= 8)).toBe(true)
    // Each takes the same top slice of income, so together they save less than their sum.
    expect(overlap).toBe(true)
    expect(togetherSen).toBeLessThan(ideas.reduce((sum, i) => sum + i.savesSen, 0))
    expect(notes).toEqual([])
  })

  it('takes every figure from the engine: the estimate with the idea done, less the estimate as it stands', async () => {
    await job(7000)
    await claim('LIFESTYLE', 2000, { claimant: 'self' })
    const rules = rulesFor(2026)!
    const { withSuggested } = await prepare(db, aina, 2026)
    const before = assess(rules, withSuggested).taxSen
    const { ideas } = await ideasFor()
    const lifestyle = ideas.find(i => i.action.to.endsWith('relief=LIFESTYLE'))
    const after = assess(rules, { ...withSuggested, claims: [...withSuggested.claims, { id: 'x', code: 'LIFESTYLE', amountSen: RM(500), claimant: 'self', dependentId: null }] }).taxSen
    expect(lifestyle).toMatchObject({ savesSen: before - after, needsSen: RM(500) })
  })

  it('counts confirming what is suggested and claiming bills already kept, which cost nothing', async () => {
    await job(7000)
    await claim('SSPN', 3000, { status: 'suggested' })
    for (const month of ['01', '02']) {
      const [bill] = await db.insert(documents).values({ personId: aina, year: 2026, sha256: `h${n++}`, mime: 'application/pdf', sizeBytes: 1, fileName: 'maxis.pdf', kind: 'receipt', vendor: 'Maxis Broadband Sdn Bhd', documentDate: `2026-${month}-18`, totalSen: RM(99) }).returning({ id: documents.id })
      await claim('LIFESTYLE', 99, { claimant: 'self', documentIds: [bill!.id] })
    }
    for (const month of ['03', '04']) await db.insert(documents).values({ personId: aina, year: 2026, sha256: `h${n++}`, mime: 'application/pdf', sizeBytes: 1, fileName: 'maxis.pdf', kind: 'receipt', vendor: 'MAXIS BROADBAND', documentDate: `2026-${month}-18`, totalSen: RM(99) })
    const rules = rulesFor(2026)!
    const { withSuggested } = await prepare(db, aina, 2026)
    const without = { ...withSuggested, claims: withSuggested.claims.filter(c => c.code !== 'SSPN') }
    const { ideas } = await ideasFor()
    expect(of(ideas, 'confirmSuggestions')).toMatchObject([{
      title: 'Confirm your suggested claims', savesSen: assess(rules, without).taxSen - assess(rules, withSuggested).taxSen, needs: 'Nothing to spend', needsSen: 0, action: { to: '/' },
      detail: `1 suggested claim, RM${sp}3,000, does not count until you confirm it.`,
    }])
    expect(of(ideas, 'unclaimedBills')).toMatchObject([{
      title: 'Claim bills already in Records', detail: `2 MAXIS BROADBAND bills, RM${sp}198 in all, fit Lifestyle.`, needs: 'Nothing to spend', needsSen: 0, action: { to: '/records?show=needs' },
    }])
    // RM 198 off the 11% band, after the suggestions.
    expect(of(ideas, 'unclaimedBills')[0]?.savesSen).toBe(RM(198 * 0.11))
  })

  it('finds nothing for someone with no income', async () => {
    expect(await ideasFor()).toMatchObject({ ideas: [], togetherSen: null, overlap: false })
    await addSource(db, { personId: aina, kind: 'side', name: 'Kedai kek', startDate: '2026-01-01', isRegular: false, total: { year: 2026, totalSen: 0 } })
    expect((await ideasFor()).ideas).toEqual([])
  })

  it('finds nothing for someone already at every limit', async () => {
    await job(7000)
    for (const code of ['PRS_ANNUITY', 'SSPN', 'INSURANCE_EDU_MEDICAL', 'LIFESTYLE', 'LIFESTYLE_SPORTS', 'MEDICAL_SERIOUS']) await claim(code, 10000, { claimant: 'self' })
    await claim('PARENTS_MEDICAL', 8000, { claimant: 'parent' })
    await claim('LIFE_INSURANCE', 3000)
    await claim('EPF_VOLUNTARY', 7000)
    expect([...oftenPaid, ...savings].length).toBe(9)
    expect((await ideasFor()).ideas).toEqual([])
  })

  it('never suggests spending more in a year that is over: only documents the person may already have', async () => {
    await savePersonYear(db, aina, 2025, { maritalStatus: 'single', facts })
    await job(7000)
    const { ideas } = await ideasFor(2025, '2026-03-01')
    expect(ideas.length).toBeGreaterThan(0)
    expect(ideas.map(i => i.kind).filter(k => k === 'roomLeft' || k === 'topUp')).toEqual([])
    const gym = of(ideas, 'mayHave').find(i => i.title === 'Gym or sports')
    expect(gym).toMatchObject({ needs: 'A receipt dated 2025 that is not in Records yet', needsSen: null, by: rulesFor(2025)!.filing.BE.due })
    expect(gym?.detail).toMatch(/^If you paid for this in 2025 and kept the receipt, up to RM\u00A0[\d,]+ counts under Sports and gym\.$/)
  })

  it('suggests nothing for a filed year, and says why', async () => {
    await job(7000)
    await fileYear(db, { personId: aina, year: 2026, filedOn: '2027-03-01', type: 'separate' }, '2027-03-02')
    expect(await ideasFor(2026, '2027-03-02')).toEqual({
      year: 2026, ideas: [], togetherSen: null, overlap: false,
      notes: ['2026 is filed, so nothing is suggested for it. If something was left out, you can amend the return on MyTax.'],
    })
  })

  describe('for a couple', () => {
    it('works out one joint return against two, both ways, when both work', async () => {
      await job(12500)
      const badrul = await marry(300)
      const view = await yearView(db, aina, 2026, TODAY)
      expect(view.household?.best.kind).toBe('joint')
      const { ideas, overlap } = await ideasFor()
      const [joint] = of(ideas, 'jointReturn')
      expect(joint).toMatchObject({
        title: 'File one joint return', savesSen: view.household!.separateSen - view.household!.jointSen, needsSen: null, by: view.due, action: { to: '/year#file' },
        needs: 'Choose joint assessment when you both file', // Both ways come to the same here, so whose name it is under follows the order the Year page compares them in.
        detail: expect.stringMatching(new RegExp(`^One return under (Aina|Badrul) comes to ${ringgit(view.household!.jointSen)} for you both\\. Two returns come to ${ringgit(view.household!.separateSen)}\\.$`)),
      })
      expect(joint!.savesSen).toBeGreaterThan(MIN_SAVING_SEN)
      expect(overlap).toBe(true)
      expect(badrul).toBeTruthy()
    })

    it('says separate is lower, with both figures, when a joint return would cost more', async () => {
      await job(7000)
      await marry(6000)
      const view = await yearView(db, aina, 2026, TODAY)
      expect(view.household?.best.kind).toBe('separate')
      const { ideas, notes } = await ideasFor()
      expect(of(ideas, 'jointReturn')).toEqual([])
      expect(view.household!.jointSen).toBeGreaterThan(view.household!.separateSen)
      expect(notes).toContain(`Two separate returns come to ${ringgit(view.household!.separateSen)} for you both, and one joint return to ${ringgit(view.household!.jointSen)}, so separate is lower.`)
    })

    it('does not offer a joint return when only one of them has income', async () => {
      await job(12500)
      await marry(null)
      const { ideas } = await ideasFor()
      expect(of(ideas, 'jointReturn')).toEqual([])
      expect(ideas.length).toBeGreaterThan(0)
    })

    it('says which of them should claim a relief either can claim', async () => {
      await job(3400)
      await claim('SSPN', 8000)
      await marry(12500)
      const view = await yearView(db, aina, 2026, TODAY)
      const [better] = view.household!.betterClaimedBy
      expect(better).toMatchObject({ code: 'SSPN' })
      const [idea] = of((await ideasFor()).ideas, 'spouseClaims')
      expect(idea).toMatchObject({
        title: 'Let your spouse claim a relief', savesSen: better!.savingSen, needsSen: null, action: { to: '/year' },
        detail: 'SSPN education savings takes more tax off Badrul’s return than off yours.', needs: 'Only if Badrul paid for it',
      })
    })

    it('says which parent should claim a child', async () => {
      await job(3400)
      await marry(12500)
      const child = await addChild(db, { name: 'Mei', birthDate: '2020-07-04', claimedBy: aina })
      await saveChildYear(db, child.id, 2026, {})
      const view = await yearView(db, aina, 2026, TODAY)
      expect(view.household?.moveChildren).toHaveLength(1)
      const [idea] = of((await ideasFor()).ideas, 'childClaim')
      expect(idea).toMatchObject({ title: 'Change who claims a child', detail: 'Mei claimed in full by Badrul gives the lowest tax for you both.', needs: 'Change the share on Year', action: { to: '/year#details' } })
      expect(idea!.savesSen).toBeGreaterThan(MIN_SAVING_SEN)
    })

    it('moves what is over a limit to the spouse it would count for', async () => {
      await job(7000)
      await claim('LIFESTYLE', 4000, { claimant: 'self' })
      await marry(7000)
      const [idea] = of((await ideasFor()).ideas, 'excessToSpouse')
      // RM 1,500 over the RM 2,500 limit, at Badrul's 19% and 11%.
      expect(idea).toMatchObject({
        title: 'Move what is over a limit', detail: `RM${sp}1,500 of Lifestyle is over your limit and would count on Badrul’s return.`, needs: 'Only if Badrul paid for that part',
        savesSen: RM(650 * 0.19 + 850 * 0.11), action: { to: '/year' },
      })
    })
  })

  it('says what they come to, and whether that is a sum', () => {
    const idea = (savesSen: number): Idea => ({ kind: 'roomLeft', title: 'Dentist', detail: 'RM 100 more counts.', savesSen, needs: 'Spend it', needsSen: 100, by: null, action: { label: 'Add', to: '/add' } })
    expect(savingsTotal({ ideas: [idea(5000)], togetherSen: 5000, overlap: false })).toBeNull()
    expect(savingsTotal({ ideas: [idea(5000), idea(2000)], togetherSen: 7000, overlap: false })).toBe(`All of them together: RM${sp}70 off your tax.`)
    expect(savingsTotal({ ideas: [idea(5000), idea(2000)], togetherSen: 6000, overlap: true })).toBe(`These overlap, so the savings do not add up. All of them together: RM${sp}60 off your tax.`)
    expect(savingsTotal({ ideas: [idea(5000), idea(2000)], togetherSen: null, overlap: true })).toBe('These overlap, so the savings do not add up.')
    expect(savingRows([idea(5000)])).toEqual([{ heading: null, rows: [{ key: 'roomLeft-0', title: 'Dentist', detail: 'RM 100 more counts. Spend it.', to: '/add', amount: `RM${sp}50` }] }])
  })
})
