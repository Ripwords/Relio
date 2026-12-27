import { describe, expect, it } from 'vitest'
import { assess } from '../src/index'
import { RM, child, claim, person, relief, rules } from './helpers'

describe('child relief', () => {
  const disabled = { isDisabled: true }
  it.each([
    [2025, '2015-05-01', 'none', 8000],
    [2025, '2005-05-01', 'tertiaryLocal', 16000],
    [2023, '2003-05-01', 'tertiaryLocal', 14000],
    [2024, '2012-05-01', 'none', 6000],
  ] as const)('gives a disabled child the disabled rate once: YA%i born %s, %s', (year, born, education, expected) => {
    const r = assess(rules(year), person(year, 100000, { dependents: [child('k', born, { ...disabled, education })] }))
    const total = r.reliefs.filter(x => x.code.startsWith('CHILD_')).reduce((n, x) => n + x.allowedSen, 0)
    expect(total).toBe(RM(expected))
  })

  it('keeps under-18 relief in the year a child turns 18, and never gives two basic reliefs', () => {
    const turning = child('k', '2008-06-15', { education: 'tertiaryLocal' })
    const r = assess(rules(2026), person(2026, 100000, { dependents: [turning] }))
    expect(relief(r, 'CHILD_TERTIARY').allowedSen).toBe(RM(8000))
    expect(relief(r, 'CHILD_UNDER_18').allowedSen).toBe(0)
    const notStudying = assess(rules(2026), person(2026, 100000, { dependents: [{ ...turning, education: 'none' }] }))
    expect(relief(notStudying, 'CHILD_UNDER_18').allowedSen).toBe(RM(2000))
  })

  it('ends under-18 relief the year after, and on a 1 January birthday', () => {
    for (const born of ['2007-06-15', '2008-01-01']) {
      const r = assess(rules(2026), person(2026, 100000, { dependents: [child('k', born)] }))
      expect(relief(r, 'CHILD_UNDER_18').allowedSen).toBe(0)
    }
  })

  it('refuses a married child and one whose own income is higher than the relief', () => {
    for (const over of [{ isMarried: true }, { incomeExceedsRelief: true }]) {
      const r = assess(rules(2026), person(2026, 100000, { dependents: [child('k', '2015-01-02', over)] }))
      expect(relief(r, 'CHILD_UNDER_18').allowedSen).toBe(0)
    }
  })

  it('asks instead of guessing when the birth date is unknown', () => {
    const r = assess(rules(2026), person(2026, 100000, { dependents: [{ ...child('k', '2015-01-02'), birthDate: null }] }))
    const under18 = relief(r, 'CHILD_UNDER_18')
    expect(under18.allowedSen).toBe(0)
    expect(under18.status).toBe('needsInfo')
    expect(under18.missing).toContainEqual({ key: 'birthDate', dependentId: 'k' })
  })

  it('halves the relief only for a shared child, and gives none when the other parent claims', () => {
    const half = assess(rules(2026), person(2026, 100000, { dependents: [child('k', '2015-01-02', { sharePercent: 50 })] }))
    expect(relief(half, 'CHILD_UNDER_18').allowedSen).toBe(RM(1000))
    const none = assess(rules(2026), person(2026, 100000, { dependents: [child('k', '2015-01-02', { sharePercent: 0 })] }))
    expect(relief(none, 'CHILD_UNDER_18').allowedSen).toBe(0)
  })
})

describe('housing loan interest', () => {
  const owner = (year: number, first: number, over = {}) => {
    const base = person(year, 100000)
    return { ...base, facts: { ...base.facts, propertyIsFirstHome: true, propertyIsRentedOut: false },
      property: { priceSen: RM(480000), agreementDate: '2025-08-01', firstInterestYear: first, sharePercent: 100, ...over },
      claims: [claim('HOUSING_LOAN_INTEREST', 9100)] }
  }
  it('runs for three years from the first interest, not for the agreement window', () => {
    expect(relief(assess(rules(2025), owner(2025, 2025)), 'HOUSING_LOAN_INTEREST').allowedSen).toBe(RM(7000))
    expect(relief(assess(rules(2027), owner(2027, 2025)), 'HOUSING_LOAN_INTEREST').allowedSen).toBe(RM(7000))
    expect(relief(assess(rules(2027), owner(2027, 2024)), 'HOUSING_LOAN_INTEREST').allowedSen).toBe(0)
  })
  it('refuses an agreement signed outside the window', () => {
    expect(relief(assess(rules(2026), owner(2026, 2026, { agreementDate: '2024-12-31' })), 'HOUSING_LOAN_INTEREST').allowedSen).toBe(0)
  })
  it('uses the price tier, nothing above RM750,000, and a co-owner share', () => {
    const at = (over: object) => relief(assess(rules(2026), owner(2026, 2026, over)), 'HOUSING_LOAN_INTEREST').allowedSen
    expect(at({ priceSen: RM(500000) })).toBe(RM(7000))
    expect(at({ priceSen: RM(500000.01) })).toBe(RM(5000))
    expect(at({ priceSen: RM(750000.01) })).toBe(0)
    expect(at({ sharePercent: 48 })).toBe(RM(3360))
  })
  it('asks for the price before counting anything', () => {
    const r = relief(assess(rules(2026), owner(2026, 2026, { priceSen: null })), 'HOUSING_LOAN_INTEREST')
    expect(r.allowedSen).toBe(0)
    expect(r.status).toBe('needsInfo')
    expect(r.missing).toContainEqual({ key: 'propertyPrice' })
  })
})

describe('who a claim is for', () => {
  it('refuses fertility treatment for a child and courses for a spouse', () => {
    const p = person(2026, 100000, { maritalStatus: 'married', claims: [
      claim('MEDICAL_FERTILITY', 5000, { claimant: 'child' }),
      claim('LIFESTYLE_COURSES', 900, { claimant: 'spouse' }),
      claim('LIFESTYLE', 700, { claimant: 'spouse' }),
    ] })
    const r = assess(rules(2026), p)
    expect(relief(r, 'MEDICAL_SERIOUS').allowedSen).toBe(0)
    expect(relief(r, 'LIFESTYLE').allowedSen).toBe(RM(700))
    expect(r.claims.filter(c => c.status === 'ineligible')).toHaveLength(2)
  })
  it('does not count a claim until it knows who it was for', () => {
    const r = assess(rules(2026), person(2026, 100000, { claims: [claim('LIFESTYLE', 700, { claimant: null })] }))
    expect(relief(r, 'LIFESTYLE').allowedSen).toBe(0)
    expect(r.claims[0]?.status).toBe('needsInfo')
  })
  it('counts grandparents only from YA2025', () => {
    const p = (y: number) => person(y, 100000, { claims: [claim('PARENTS_MEDICAL', 3000, { claimant: 'grandparent' })] })
    expect(relief(assess(rules(2024), p(2024)), 'PARENTS_MEDICAL').allowedSen).toBe(0)
    expect(relief(assess(rules(2025), p(2025)), 'PARENTS_MEDICAL').allowedSen).toBe(RM(3000))
  })
  it('allows a transit centre to age 12 but a nursery only to age 6', () => {
    const kid = child('k', '2016-03-01')
    const r = assess(rules(2026), person(2026, 100000, { dependents: [kid], claims: [
      claim('CHILDCARE_NURSERY', 1000, { claimant: 'child', dependentId: 'k' }),
      claim('CHILDCARE_TRANSIT', 1500, { claimant: 'child', dependentId: 'k' }),
    ] }))
    expect(relief(r, 'CHILDCARE').allowedSen).toBe(RM(1500))
  })
})

describe('spouse', () => {
  const married = (over: object) => {
    const p = person(2026, 100000, { maritalStatus: 'married' })
    return { ...p, facts: { ...p.facts, ...over } }
  }
  it('gives disabled spouse relief only with spouse relief', () => {
    const earning = assess(rules(2026), married({ spouseHasIncome: true, spouseIsDisabled: true }))
    expect(relief(earning, 'DISABLED_SPOUSE').allowedSen).toBe(0)
    const none = assess(rules(2026), married({ spouseHasIncome: false, spouseIsDisabled: true }))
    expect(relief(none, 'DISABLED_SPOUSE').allowedSen).toBe(RM(6000))
    expect(relief(none, 'SPOUSE_ALIMONY').allowedSen).toBe(RM(4000))
  })
  it('never treats an unanswered question as no', () => {
    const r = assess(rules(2026), married({}))
    expect(relief(r, 'SPOUSE').status).toBe('needsInfo')
    expect(relief(r, 'SPOUSE').allowedSen).toBe(0)
    expect(relief(r, 'SPOUSE').missing).toContainEqual({ key: 'spouseHasIncome' })
  })
})

describe('limits', () => {
  it('caps sub-limits inside their parent', () => {
    const r = assess(rules(2026), person(2026, 100000, { claims: [
      claim('MEDICAL_SERIOUS', 9500), claim('MEDICAL_CHECKUP', 1800),
    ] }))
    expect(relief(r, 'MEDICAL_CHECKUP').allowedSen).toBe(RM(1000))
    expect(relief(r, 'MEDICAL_SERIOUS').allowedSen).toBe(RM(10000))
    expect(relief(r, 'MEDICAL_CHECKUP').leftSen).toBe(0)
  })
  it('spills voluntary EPF into the life insurance limit', () => {
    const r = assess(rules(2026), person(2026, 100000, { claims: [
      claim('EPF_CONTRIBUTION', 3000), claim('LIFE_INSURANCE', 1200), claim('EPF_VOLUNTARY', 5000),
    ] }))
    expect(relief(r, 'EPF_VOLUNTARY').allowedSen).toBe(RM(2800))
    expect(relief(r, 'INSURANCE_LIFE_EPF').allowedSen).toBe(RM(7000))
  })
  it('blocks breastfeeding equipment the year after a claim, and asks when history is unknown', () => {
    const base = { dependents: [child('k', '2025-02-01')], claims: [claim('BREASTFEEDING', 800, { claimant: 'child' as const, dependentId: 'k' })] }
    expect(relief(assess(rules(2026), person(2026, 100000, { ...base, history: { BREASTFEEDING: [2025] } })), 'BREASTFEEDING').allowedSen).toBe(0)
    expect(relief(assess(rules(2026), person(2026, 100000, { ...base, history: { BREASTFEEDING: [2024] } })), 'BREASTFEEDING').allowedSen).toBe(RM(800))
    expect(relief(assess(rules(2026), person(2026, 100000, base)), 'BREASTFEEDING').missing).toContainEqual({ key: 'history', code: 'BREASTFEEDING' })
  })
  it('lets a YA2026 breastfeeding claim stand beside a YA2027 one', () => {
    const r = assess(rules(2027), person(2027, 100000, { dependents: [child('k', '2026-02-01')], history: { BREASTFEEDING: [2026] },
      claims: [claim('BREASTFEEDING', 800, { claimant: 'child', dependentId: 'k' })] }))
    expect(relief(r, 'BREASTFEEDING').allowedSen).toBe(RM(800))
  })
  it('allows a home camera once in 2026 and 2027', () => {
    const p = (claimed: number[]) => person(2027, 100000, { history: { HOME_CCTV: claimed }, claims: [claim('HOME_CCTV', 900)] })
    expect(relief(assess(rules(2027), p([2026])), 'HOME_CCTV').allowedSen).toBe(0)
    expect(relief(assess(rules(2027), p([])), 'HOME_CCTV').allowedSen).toBe(RM(900))
  })
  it('reports a relief that does not exist that year instead of dropping it', () => {
    const r = assess(rules(2024), person(2024, 100000, { claims: [claim('HOUSING_LOAN_INTEREST', 9100)] }))
    expect(r.claims[0]?.status).toBe('notInThisYear')
  })
})

describe('tax', () => {
  // LHDN's own cumulative figures: tax at the top of each band.
  it.each([
    [5000, 0], [20000, 150], [35000, 600], [50000, 1500], [70000, 3700], [100000, 9400],
    [400000, 84400], [600000, 136400], [2000000, 528400],
  ])('YA2025 and YA2026: chargeable RM%i gives RM%i before rebates', (chargeable, tax) => {
    for (const y of [2025, 2026]) expect(assess(rules(y), person(y, chargeable + 9000)).bandTaxSen).toBe(RM(tax))
  })
  it.each([[70000, 3700], [100000, 9100], [150000, 21100], [400000, 83600], [600000, 135600], [1000000, 247600]])(
    'YA2027 Bill: chargeable RM%i gives RM%i', (chargeable, tax) => {
      expect(assess(rules(2027), person(2027, chargeable + 12000)).bandTaxSen).toBe(RM(tax))
    })

  it('gives the rebate at exactly RM35,000 and not one sen above', () => {
    expect(assess(rules(2026), person(2026, 44000)).taxSen).toBe(RM(200))
    expect(assess(rules(2026), person(2026, 44000.01)).taxSen).toBe(RM(600))
  })
  it('counts the rebate in what one more ringgit of relief would save', () => {
    const r = assess(rules(2026), person(2026, 45000))
    expect(r.taxSen).toBe(RM(660))
    expect(relief(r, 'LIFESTYLE').couldSaveSen).toBe(RM(660) - RM(155))
  })
  it('never refunds zakat', () => {
    const r = assess(rules(2026), person(2026, 60000, { claims: [claim('ZAKAT', 9999)] }))
    expect(r.taxSen).toBe(0)
    expect(r.rebates.zakatSen).toBe(RM(1610))
  })
  it('limits approved donations to 10% of income but not gifts to government', () => {
    const r = assess(rules(2026), person(2026, 100000, { claims: [claim('DONATION_APPROVED', 15000), claim('GIFT_GOVERNMENT', 2000)] }))
    expect(r.donations).toEqual({ claimedSen: RM(17000), allowedSen: RM(12000) })
    expect(r.chargeableSen).toBe(RM(79000))
  })
  it('never lets a negative side income reduce salary', () => {
    const p = person(2026, 100000)
    expect(assess(rules(2026), { ...p, income: { ...p.income, businessSen: RM(-20000) } }).incomeSen).toBe(RM(100000))
  })
})

// LHDN Public Ruling 5/2026, paragraph 6.9.3(b): for YA 2025 to 2027, money taken out to pay for a child's studies at
// diploma level or above is left out of the net deposit. Its example in the YA2025 Form B notes (H13): RM8,500 put in,
// RM3,000 taken out for university registration and RM2,000 for something else, so RM6,500 is allowed.
describe('SSPN net deposit', () => {
  const putIn = 8500
  const takenOut = [{ rm: 3000, forHigherStudies: true }, { rm: 2000, forHigherStudies: false }]
  it.each([2025, 2026, 2027])('gives the official example RM6,500 in YA%i when the withdrawal for studies is left out, as the rules say', (year) => {
    const net = putIn - takenOut.filter(w => !w.forHigherStudies).reduce((sum, w) => sum + w.rm, 0)
    expect(net).toBe(6500)
    const kid = child('k', `${year - 19}-03-01`, { education: 'tertiaryLocal' })
    const r = assess(rules(year), person(year, 100000, { dependents: [kid], claims: [claim('SSPN', net, { claimant: 'child', dependentId: 'k' })] }))
    expect(relief(r, 'SSPN')).toMatchObject({ claimedSen: RM(6500), allowedSen: RM(6500), leftSen: RM(1500) })
    // Taking every withdrawal off, as the rules said before, gave RM3,000 less relief.
    const before = assess(rules(year), person(year, 100000, { dependents: [kid], claims: [claim('SSPN', putIn - 5000, { claimant: 'child', dependentId: 'k' })] }))
    expect(r.reliefSen - before.reliefSen).toBe(RM(3000))
  })
})

