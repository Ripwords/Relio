import { describe, expect, it } from 'vitest'
import { assess, compareHousehold, type YearInput } from '../src/index'
import { RM, claim, person, rules } from './helpers'

const earning = (salary: number, over: Partial<YearInput> = {}) => assess(rules(2026), person(2026, salary, over))

describe('a business loss', () => {
  it('comes off other income of the same year', () => {
    const r = earning(100000, { businessLossSen: RM(20000) })
    expect(r.incomeSen).toBe(RM(100000))
    expect(r.lossSen).toBe(RM(20000))
    expect(r.taxSen).toBe(earning(80000).taxSen)
  })
  it('never takes off more than was earned', () => {
    const r = earning(15000, { businessLossSen: RM(40000) })
    expect(r.lossSen).toBe(RM(15000))
    expect(r.chargeableSen).toBe(0)
  })
  it('leaves the donation limit at a share of income before the loss', () => {
    const r = earning(100000, { businessLossSen: RM(20000), claims: [claim('DONATION_APPROVED', 50000)] })
    expect(r.donations.allowedSen).toBe(RM(10000))
  })
  it('leaves room for donations only in what the loss did not use', () => {
    const r = earning(100000, { businessLossSen: RM(95000), claims: [claim('DONATION_APPROVED', 50000)] })
    expect(r.donations.allowedSen).toBe(RM(5000))
  })
})

describe('a loss on a joint return', () => {
  const pair = (salary: number, lossSen: number): YearInput => {
    const p = person(2026, salary, { maritalStatus: 'married', ...(lossSen ? { businessLossSen: lossSen } : {}) })
    return { ...p, facts: { ...p.facts, spouseHasIncome: true, spouseIsDisabled: false, livedWithSpouseAllYear: true } }
  }
  it('uses up only the income of the spouse who made it', () => {
    const r = compareHousehold(rules(2026), pair(60000, 0), pair(10000, RM(9000)))
    const plain = compareHousehold(rules(2026), pair(60000, 0), pair(1000, 0))
    expect(r.joint.available).toBe(true)
    expect(r.joint.underASen).toBe(plain.joint.underASen)
  })
  it('is not offered when the loss leaves a spouse with no income', () => {
    expect(compareHousehold(rules(2026), pair(60000, 0), pair(10000, RM(30000))).joint.available).toBe(false)
  })
  it('does not move what is left of a loss to the other spouse', () => {
    const r = compareHousehold(rules(2026), pair(60000, 0), pair(10000, RM(30000)))
    expect(r.joint.underASen).toBe(compareHousehold(rules(2026), pair(60000, 0), pair(0, 0)).joint.underASen)
  })
})
