import { assess, emptyFacts, taxByBand, type Assessment, type Claim, type YearInput } from '@relio/tax-engine'
import { flattenReliefs, rulesFor } from '@relio/tax-rules'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bandLine, estimateWhy, roomLine, summaryBarLabel, summaryHeadline, summaryLegend, summaryRows } from '../app/utils/year-summary'
import type { Db } from '../db/client'
import { addClaim } from '../server/services/claims'
import { fileYear } from '../server/services/filing'
import { addSource } from '../server/services/income'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { yearView, type YearView } from '../server/services/year'
import { MIN_SHARE, estimateRange, shares, stillToUse, yearSummary } from '../shared/year-summary'
import { RM, emptyTables, testDb } from './db'

const rules = rulesFor(2026)
if (!rules) throw new Error('no rules for 2026')
const claimable = flattenReliefs(rules.reliefs).filter(r => !r.automatic && r.claimable !== false).map(r => r.code)

const person = (salary: number, over: Partial<YearInput> = {}): YearInput => ({
  year: 2026, income: { employmentSen: RM(salary), businessSen: 0, otherSen: 0 }, maritalStatus: 'single', gender: 'female', joint: false,
  facts: { ...emptyFacts(), selfIsDisabled: false, isCitizen: true }, property: { priceSen: null, agreementDate: null, firstInterestYear: null, sharePercent: 100 },
  dependents: [], history: {}, claims: [], ...over,
})
const claim = (code: string, amount: number): Claim => ({ id: code, code, amountSen: RM(amount), claimant: 'self', dependentId: null })
const source = (basis: YearView['sources'][number]['basis'] = 'estimate') => ({ basis })
type Seen = Parameters<typeof yearSummary>[0]
/** A year as the Year page gets it, from what is confirmed and what is still only expected. */
function seen(confirmed: Assessment, possible: Assessment = confirmed, over: Partial<Seen> = {}): Seen {
  const bands = (a: Assessment) => taxByBand(rules!.bands, a.chargeableSen)
  return { sources: [source()], confirmed, possible, filed: null, taxBands: { confirmed: bands(confirmed), possible: bands(possible) }, claimable, ...over }
}
const split = (view: Seen) => {
  const s = yearSummary(view)
  if (s.kind !== 'split') throw new Error(`not a split: ${s.kind}`)
  return s
}

describe('the bar of where the income goes', () => {
  it('gives every part its share, and a part too small to see a least width', () => {
    expect(shares([25, 75])).toEqual([25, 75])
    expect(shares([0, 40, 60])).toEqual([0, 40, 60])
    const [tiny, rest] = shares([1, 999])
    expect(tiny).toBe(MIN_SHARE)
    expect(rest).toBe(100 - MIN_SHARE)
    const three = shares([1, 2, 997])
    expect(three.slice(0, 2)).toEqual([MIN_SHARE, MIN_SHARE])
    expect(three.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 6)
    expect(shares([0, 0])).toEqual([0, 0])
  })
})

describe('the summary of a year', () => {
  it('splits the income into what reliefs cover and what is taxed, with the tax', () => {
    const a = assess(rules, person(114_000, { claims: [claim('EPF_CONTRIBUTION', 4000), claim('LIFESTYLE', 2500), claim('MEDICAL_SERIOUS', 9330)] }))
    const s = split(seen(a))
    expect(s).toMatchObject({ filed: false, incomeSen: RM(114_000), coveredSen: RM(24_830), taxedSen: RM(89_170), beforeSen: 0, tax: { lowSen: a.taxSen, highSen: a.taxSen } })
    expect(s.segments.map(x => [x.part, x.sen])).toEqual([['reliefs', RM(24_830)], ['taxed', RM(89_170)]])
    expect(s.segments.reduce((n, x) => n + x.share, 0)).toBeCloseTo(100, 6)
    expect(summaryHeadline(s)).toBe(`Of RM 114,000 income, RM 24,830 is covered by reliefs and RM 89,170 is taxed. Estimated tax: RM ${Math.round(a.taxSen / 100).toLocaleString('en-MY')}.`)
    expect(summaryBarLabel(s)).toBe('Income of RM 114,000: RM 24,830 covered by reliefs, RM 89,170 taxed.')
    expect(summaryLegend(s)).toEqual([{ part: 'reliefs', label: 'Covered by reliefs', amount: 'RM 24,830' }, { part: 'taxed', label: 'Taxed', amount: 'RM 89,170' }])
  })

  it('shows the same range as Home, and splits the income as the lower figure does', () => {
    const confirmed = assess(rules, person(114_000))
    const possible = assess(rules, person(114_000, { claims: [claim('EPF_CONTRIBUTION', 4000)] }))
    const view = seen(confirmed, possible)
    expect(estimateRange(view)).toEqual({ lowSen: possible.taxSen, highSen: confirmed.taxSen })
    const s = split(view)
    expect(s.tax).toEqual(estimateRange(view))
    expect(s.coveredSen).toBe(possible.reliefSen)
    expect(summaryHeadline(s)).toMatch(/Estimated tax: RM [\d,]+ to RM [\d,]+\.$/)
    // What is only expected never raises the estimate, so then the confirmed figures are the ones shown.
    const odd = split(seen(possible, confirmed))
    expect(odd.tax).toEqual({ lowSen: possible.taxSen, highSen: possible.taxSen })
    expect(odd.coveredSen).toBe(possible.reliefSen)
  })

  it('says why the estimate is a range', () => {
    expect(estimateWhy({ suggested: [{ code: 'EPF_CONTRIBUTION', name: 'EPF', amountSen: 1 }], claims: [] })).toBe('The lower figure counts the EPF and SOCSO expected from your pay.')
    expect(estimateWhy({ suggested: [], claims: [{ status: 'suggested' }] })).toBe('The lower figure counts claims you have not confirmed yet.')
  })

  it('stays true when no income is taxed', () => {
    const a = assess(rules, person(8000))
    const s = split(seen(a))
    expect(s).toMatchObject({ coveredSen: RM(8000), taxedSen: 0 })
    expect(s.segments.map(x => x.part)).toEqual(['reliefs'])
    expect(summaryHeadline(s)).toBe('All RM 8,000 of your income is covered by reliefs. No tax to pay.')
  })

  it('says no tax to pay when rebates take all of it', () => {
    const a = assess(rules, person(30_000))
    expect(a.chargeableSen).toBeGreaterThan(0)
    expect(a.taxSen).toBe(0)
    expect(summaryHeadline(split(seen(a)))).toBe('Of RM 30,000 income, RM 9,000 is covered by reliefs and RM 21,000 is taxed. No tax to pay.')
  })

  it('shows a business loss and donations as what comes off first', () => {
    const a = assess(rules, person(60_000, { income: { employmentSen: RM(60_000), businessSen: 0, otherSen: 0 }, businessLossSen: RM(10_000), claims: [claim('DONATION_APPROVED', 1000)] }))
    const s = split(seen(a))
    expect(s).toMatchObject({ incomeSen: RM(60_000), beforeSen: RM(11_000), lossSen: RM(10_000), donationsSen: RM(1000), coveredSen: RM(9000), taxedSen: RM(40_000) })
    expect(s.segments.map(x => x.part)).toEqual(['before', 'reliefs', 'taxed'])
    expect(summaryHeadline(s)).toMatch(/^Of RM 60,000 income, RM 11,000 is taken off by a business loss and donations, RM 9,000 is covered by reliefs and RM 40,000 is taxed\./)
    expect(summaryLegend(s)[0]).toEqual({ part: 'before', label: 'Business loss and donations', amount: 'RM 11,000' })
  })

  it('has no chart without income, and says which step is missing', () => {
    const none = assess(rules, person(0))
    expect(yearSummary(seen(none, none, { sources: [] }))).toEqual({ kind: 'noIncome' })
    expect(yearSummary(seen(none, none, { sources: [source('unknown')] }))).toEqual({ kind: 'noAmount' })
    expect(yearSummary(seen(none, none, { sources: [source('entries')] }))).toEqual({ kind: 'zero' })
  })

  it('lists how the tax is worked out, band by band, then the rebates', () => {
    const a = assess(rules, person(30_000, { claims: [{ ...claim('ZAKAT', 20) }] }))
    const s = split(seen(a))
    const rows = summaryRows(s)
    expect(rows.slice(0, s.bands?.length)).toEqual(s.bands?.map((b, i) => ({ label: bandLine(b, i), amount: `RM ${(b.taxSen / 100).toLocaleString('en-MY')}` })))
    expect(bandLine({ fromSen: 0, toSen: RM(5000), rateBp: 0, amountSen: RM(5000), taxSen: 0 }, 0)).toBe('First RM 5,000 at 0%')
    expect(bandLine({ fromSen: RM(70_000), toSen: RM(100_000), rateBp: 1900, amountSen: RM(19_170), taxSen: RM(3642.3) }, 4)).toBe('Next RM 19,170 at 19%')
    expect(bandLine({ fromSen: RM(70_000), toSen: null, rateBp: 1950, amountSen: RM(1), taxSen: 20 }, 4)).toBe('Next RM 1 at 19.5%')
    expect(rows.map(r => r.label).slice(s.bands?.length)).toEqual(['Tax before rebates', 'Rebate for yourself', 'Tax for the year'])
    expect(rows.at(-1)).toEqual({ label: 'Tax for the year', amount: 'RM 0', strong: true })
  })
})

describe('still to use', () => {
  const a = assess(rules, person(114_000, { claims: [claim('LIFESTYLE', 2500), claim('MEDICAL_SERIOUS', 1000)] }))

  it('names the three reliefs with the most tax still to save, most first, each with where a claim for it goes', () => {
    const room = stillToUse(a.reliefs, claimable)
    expect(room).toHaveLength(3)
    expect(room.map(r => r.couldSaveSen)).toEqual([...room.map(r => r.couldSaveSen)].sort((x, y) => y - x))
    for (const r of room) {
      expect(r.leftSen).toBeGreaterThan(0)
      expect(r.couldSaveSen).toBeGreaterThan(0)
      expect(claimable).toContain(r.code)
    }
    expect(room.some(r => r.code === 'LIFESTYLE')).toBe(false)
    expect(split(seen(a)).room).toEqual(room)
  })

  it('sends a claim for a group to the relief inside it that has the most room', () => {
    const group = a.reliefs.find(r => r.children.some(c => claimable.includes(c.code)) && !claimable.includes(r.code) && r.leftSen > 0 && r.couldSaveSen > 0)
    if (!group) throw new Error('no group with room in these rules')
    const [only] = stillToUse([group], claimable)
    expect(only).toMatchObject({ name: group.name, leftSen: group.leftSen, couldSaveSen: group.couldSaveSen })
    expect(group.children.map(c => c.code)).toContain(only?.code)
    expect(stillToUse([group], [])).toEqual([])
  })

  it('leaves out reliefs given automatically, those with no room and those that would save nothing', () => {
    const poor = assess(rules, person(8000))
    expect(stillToUse(poor.reliefs, claimable)).toEqual([])
    expect(stillToUse(a.reliefs, claimable).some(r => r.code === 'SELF_AND_DEPENDENTS')).toBe(false)
  })

  it('words the room left as the relief rows do', () => {
    expect(roomLine({ leftSen: RM(1500), couldSaveSen: RM(285) })).toBe('RM 1,500 left, worth up to RM 285 in tax')
    expect(roomLine({ leftSen: RM(1500), couldSaveSen: RM(285) }, 2026)).toBe('RM 1,500 not used. Any 2026 receipts you missed could save up to RM 285.')
  })
})

describe('the summary from a real year', () => {
  let db: Db
  let id: string
  beforeAll(async () => { db = await testDb() })
  beforeEach(async () => {
    await emptyTables(db)
    id = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
    await savePersonYear(db, id, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
  })

  it('carries the tax by band for both ends of the estimate, and what a claim can be added under', async () => {
    await addSource(db, { personId: id, kind: 'job', name: 'Acme', startDate: '2024-01-01', monthlySen: RM(9500) })
    const view = await yearView(db, id, 2026, '2026-12-25')
    for (const end of ['confirmed', 'possible'] as const) expect(view.taxBands[end].reduce((n, b) => n + b.taxSen, 0)).toBe(view[end].bandTaxSen)
    expect(view.taxBands.possible).not.toEqual(view.taxBands.confirmed)
    expect(view.claimable).toContain('LIFESTYLE')
    expect(view.claimable).not.toContain('SELF_AND_DEPENDENTS')
    const s = split(view)
    expect(s.tax).toEqual({ lowSen: view.possible.taxSen, highSen: view.confirmed.taxSen })
    expect(s.room.length).toBe(3)
  })

  it('shows the filed figures once the year is filed, and nothing left to use', async () => {
    await addSource(db, { personId: id, kind: 'job', name: 'Acme', startDate: '2024-01-01', monthlySen: RM(9500) })
    await addClaim(db, { personId: id, year: 2026, code: 'LIFESTYLE', amountSen: RM(1000), claimant: 'self', status: 'confirmed' })
    await fileYear(db, { personId: id, year: 2026, filedOn: '2027-03-01', type: 'separate' }, '2027-03-02')
    const filedTax = (await yearView(db, id, 2026, '2027-03-02')).confirmed.taxSen
    // Changed after filing: the summary still shows what was filed.
    await addClaim(db, { personId: id, year: 2026, code: 'LIFESTYLE', amountSen: RM(1500), claimant: 'self', status: 'confirmed' })
    const view = await yearView(db, id, 2026, '2027-03-02')
    expect(view.confirmed.taxSen).toBeLessThan(filedTax)
    expect(view.filed?.figures?.reliefSen).toBe(RM(9000 + 1000))
    expect(view.filed?.figures?.bands?.reduce((n, b) => n + b.taxSen, 0)).toBe(view.filed?.figures?.bandTaxSen)
    const s = split(view)
    expect(s).toMatchObject({ filed: true, incomeSen: RM(114_000), coveredSen: RM(10_000), tax: { lowSen: filedTax, highSen: filedTax }, room: [] })
    expect(summaryHeadline(s)).toMatch(/Tax filed: RM [\d,.]+\.$/)
  })

  it('says the tax is on the spouse’s return when the income was filed there', () => {
    const none = assess(rules, person(50_000))
    const filed = { type: 'jointWithSpouse' as const, version: 1, filedOn: '2027-03-01', taxSen: 0, changed: false, ruleRevision: 1, settledSen: null, figures: null }
    expect(yearSummary(seen(none, none, { filed }))).toEqual({ kind: 'onSpouse' })
  })
})
