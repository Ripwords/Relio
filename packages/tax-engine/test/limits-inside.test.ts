import { describe, expect, it } from 'vitest'
import { assess, type Claim, type YearInput } from '../src/index'
import { RM, child, claim, person, relief, rules } from './helpers'

// The official tables restrict some lines inside a relief. Each is the lowest of its own limit, the limit above it and what the others left.
const LAW = [2025, 2026] as const
const worked = (year: number, claims: Claim[], over: Partial<YearInput> = {}) => assess(rules(year), person(year, 100000, { claims, ...over }))
const allowed = (year: number, claims: Claim[], code: string, over: Partial<YearInput> = {}): number => relief(worked(year, claims, over), code).allowedSen
const kid = child('k', '2015-03-01')
const forKid = { claimant: 'child' as const, dependentId: 'k' }

describe('the years tested are law', () => {
  it.each(LAW)('YA%i', (year) => {
    expect(rules(year).status).toBe('law')
  })
})

describe.each(LAW)('medical expenses, YA%i', (year) => {
  it('counts RM1,000 of a RM1,350 dental claim, in the part and in the relief', () => {
    const r = worked(year, [claim('MEDICAL_DENTAL', 1350)])
    expect(relief(r, 'MEDICAL_DENTAL')).toMatchObject({ capSen: RM(1000), claimedSen: RM(1350), allowedSen: RM(1000), leftSen: 0 })
    expect(relief(r, 'MEDICAL_SERIOUS')).toMatchObject({ capSen: RM(10000), claimedSen: RM(1350), allowedSen: RM(1000), leftSen: RM(9000) })
  })

  it('takes no tax off for what is over the dental limit', () => {
    expect(worked(year, [claim('MEDICAL_DENTAL', 1350)]).taxSen).toBe(worked(year, [claim('MEDICAL_DENTAL', 1000)]).taxSen)
    expect(worked(year, [claim('MEDICAL_DENTAL', 1000)]).taxSen).toBeLessThan(worked(year, [claim('MEDICAL_DENTAL', 999)]).taxSen)
  })

  it('gives dental, check-ups and vaccination RM1,000 each, not one RM1,000 between them', () => {
    const r = worked(year, [claim('MEDICAL_DENTAL', 1200), claim('MEDICAL_CHECKUP', 1500), claim('MEDICAL_VACCINATION', 1100)])
    for (const code of ['MEDICAL_DENTAL', 'MEDICAL_CHECKUP', 'MEDICAL_VACCINATION']) expect(relief(r, code)).toMatchObject({ capSen: RM(1000), allowedSen: RM(1000), leftSen: 0 })
    expect(relief(r, 'MEDICAL_SERIOUS').allowedSen).toBe(RM(3000))
  })

  it('leaves the other parts their full room when one is used up', () => {
    const r = worked(year, [claim('MEDICAL_DENTAL', 1000)])
    expect(relief(r, 'MEDICAL_CHECKUP').leftSen).toBe(RM(1000))
    expect(relief(r, 'MEDICAL_VACCINATION').leftSen).toBe(RM(1000))
  })

  it('keeps the parts inside the RM10,000 for the whole relief', () => {
    const r = worked(year, [claim('MEDICAL_SERIOUS', 9500), claim('MEDICAL_DENTAL', 800), claim('MEDICAL_VACCINATION', 400)])
    expect(relief(r, 'MEDICAL_SERIOUS')).toMatchObject({ claimedSen: RM(10700), allowedSen: RM(10000), leftSen: 0 })
  })

  it('never says a part has more room than the relief it is inside', () => {
    const r = worked(year, [claim('MEDICAL_SERIOUS', 9800)])
    expect(relief(r, 'MEDICAL_DENTAL').leftSen).toBe(RM(200))
    expect(relief(r, 'MEDICAL_CHECKUP').leftSen).toBe(RM(200))
    expect(relief(worked(year, [claim('MEDICAL_DENTAL', 700)]), 'MEDICAL_DENTAL').leftSen).toBe(RM(300))
    expect(relief(worked(year, [claim('MEDICAL_SERIOUS', 10000)]), 'MEDICAL_DENTAL').leftSen).toBe(0)
  })

  it('keeps learning disability support inside the RM10,000 too', () => {
    const r = worked(year, [claim('MEDICAL_SERIOUS', 9000), claim('MEDICAL_LEARNDIS', 6000, forKid)], { dependents: [kid] })
    expect(relief(r, 'MEDICAL_LEARNDIS').allowedSen).toBe(RM(6000))
    expect(relief(r, 'MEDICAL_SERIOUS')).toMatchObject({ claimedSen: RM(15000), allowedSen: RM(10000), leftSen: 0 })
  })
})

describe('learning disability support has its own limit', () => {
  const support = (year: number, amount: number) => worked(year, [claim('MEDICAL_LEARNDIS', amount, forKid)], { dependents: [kid] })
  it('of RM6,000 in YA2025', () => {
    expect(relief(support(2025, 7500), 'MEDICAL_LEARNDIS')).toMatchObject({ capSen: RM(6000), allowedSen: RM(6000), leftSen: 0 })
    expect(relief(support(2025, 7500), 'MEDICAL_SERIOUS').allowedSen).toBe(RM(6000))
    expect(relief(support(2025, 2500), 'MEDICAL_LEARNDIS').leftSen).toBe(RM(3500))
  })
  it('of RM10,000 in YA2026, as the rules for that year have it', () => {
    expect(relief(support(2026, 7500), 'MEDICAL_LEARNDIS')).toMatchObject({ capSen: RM(10000), allowedSen: RM(7500), leftSen: RM(2500) })
    expect(relief(support(2026, 12000), 'MEDICAL_SERIOUS').allowedSen).toBe(RM(10000))
  })
})

describe.each(LAW)('EPF and life insurance, YA%i', (year) => {
  it('counts RM4,000 of RM5,000 EPF and RM3,000 of RM4,000 life insurance: RM7,000', () => {
    const r = worked(year, [claim('EPF_CONTRIBUTION', 5000), claim('LIFE_INSURANCE', 4000)])
    expect(relief(r, 'EPF_CONTRIBUTION')).toMatchObject({ capSen: RM(4000), allowedSen: RM(4000), leftSen: 0 })
    expect(relief(r, 'LIFE_INSURANCE')).toMatchObject({ capSen: RM(3000), allowedSen: RM(3000), leftSen: 0 })
    expect(relief(r, 'INSURANCE_LIFE_EPF')).toMatchObject({ capSen: RM(7000), claimedSen: RM(9000), allowedSen: RM(7000), leftSen: 0 })
  })

  it('does not let EPF use the life insurance part, or the other way round', () => {
    expect(allowed(year, [claim('EPF_CONTRIBUTION', 7000)], 'INSURANCE_LIFE_EPF')).toBe(RM(4000))
    expect(allowed(year, [claim('LIFE_INSURANCE', 7000)], 'INSURANCE_LIFE_EPF')).toBe(RM(3000))
  })

  it('lets voluntary EPF fill only what the two parts left', () => {
    const full = worked(year, [claim('EPF_CONTRIBUTION', 5000), claim('LIFE_INSURANCE', 4000), claim('EPF_VOLUNTARY', 2000)])
    expect(relief(full, 'EPF_VOLUNTARY')).toMatchObject({ allowedSen: 0, leftSen: 0 })
    expect(relief(full, 'INSURANCE_LIFE_EPF').allowedSen).toBe(RM(7000))
    const some = worked(year, [claim('EPF_CONTRIBUTION', 3500), claim('LIFE_INSURANCE', 1000), claim('EPF_VOLUNTARY', 5000)])
    expect(relief(some, 'EPF_VOLUNTARY')).toMatchObject({ capSen: RM(2500), allowedSen: RM(2500), leftSen: 0 })
    expect(relief(some, 'INSURANCE_LIFE_EPF').allowedSen).toBe(RM(7000))
    const alone = worked(year, [claim('EPF_VOLUNTARY', 9000)])
    expect(relief(alone, 'EPF_VOLUNTARY').allowedSen).toBe(RM(7000))
    expect(relief(alone, 'INSURANCE_LIFE_EPF').allowedSen).toBe(RM(7000))
  })
})

describe.each(LAW)('other reliefs with a limit inside, YA%i', (year) => {
  it('counts RM2,000 of upskilling courses, inside the RM7,000 for education', () => {
    const r = worked(year, [claim('EDUCATION_UPSKILL', 2500)])
    expect(relief(r, 'EDUCATION_UPSKILL')).toMatchObject({ capSen: RM(2000), allowedSen: RM(2000), leftSen: 0 })
    expect(relief(r, 'EDUCATION_SELF')).toMatchObject({ allowedSen: RM(2000), leftSen: RM(5000) })
    const both = worked(year, [claim('EDUCATION_SELF', 6000), claim('EDUCATION_UPSKILL', 2500)])
    expect(relief(both, 'EDUCATION_SELF')).toMatchObject({ claimedSen: RM(8500), allowedSen: RM(7000), leftSen: 0 })
    expect(relief(worked(year, [claim('EDUCATION_SELF', 6500)]), 'EDUCATION_UPSKILL').leftSen).toBe(RM(500))
  })

  it('counts RM1,000 of a parent’s check-up, inside the RM8,000 for their care', () => {
    const parent = { claimant: 'parent' as const }
    const r = worked(year, [claim('PARENTS_CHECKUP', 1400, parent)])
    expect(relief(r, 'PARENTS_CHECKUP')).toMatchObject({ capSen: RM(1000), allowedSen: RM(1000), leftSen: 0 })
    expect(relief(r, 'PARENTS_MEDICAL')).toMatchObject({ allowedSen: RM(1000), leftSen: RM(7000) })
    const both = worked(year, [claim('PARENTS_MEDICAL', 7500, parent), claim('PARENTS_CHECKUP', 1400, parent)])
    expect(relief(both, 'PARENTS_MEDICAL')).toMatchObject({ claimedSen: RM(8900), allowedSen: RM(8000), leftSen: 0 })
    expect(relief(worked(year, [claim('PARENTS_MEDICAL', 7600, parent)]), 'PARENTS_CHECKUP').leftSen).toBe(RM(400))
  })

  it('shares one RM2,500 between an EV charger and a composter', () => {
    const r = worked(year, [claim('EV_CHARGER', 2000), claim('FOOD_COMPOSTER', 1500)], { history: { FOOD_COMPOSTER: [] } })
    expect(relief(r, 'EV_CHARGER').allowedSen).toBe(RM(2000))
    expect(relief(r, 'FOOD_COMPOSTER').allowedSen).toBe(RM(1500))
    expect(relief(r, 'EV_CHARGING')).toMatchObject({ capSen: RM(2500), claimedSen: RM(3500), allowedSen: RM(2500), leftSen: 0 })
    const one = worked(year, [claim('EV_CHARGER', 2000)], { history: { FOOD_COMPOSTER: [] } })
    expect(relief(one, 'FOOD_COMPOSTER').leftSen).toBe(RM(500))
    expect(relief(one, 'EV_CHARGER').leftSen).toBe(RM(500))
  })
})

it('shares the same RM2,500 with a grinder and home CCTV from YA2026', () => {
  const history = { FOOD_COMPOSTER: [], FOOD_GRINDER: [], HOME_CCTV: [] }
  const r = worked(2026, [claim('EV_CHARGER', 900), claim('FOOD_COMPOSTER', 800), claim('FOOD_GRINDER', 700), claim('HOME_CCTV', 600)], { history })
  expect(relief(r, 'EV_CHARGING')).toMatchObject({ claimedSen: RM(3000), allowedSen: RM(2500), leftSen: 0 })
  expect(relief(r, 'HOME_CCTV').leftSen).toBe(0)
})
