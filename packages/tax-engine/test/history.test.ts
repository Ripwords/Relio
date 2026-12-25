import { describe, expect, it } from 'vitest'
import { assess, compareHousehold, dependsOnHistory, historyStops } from '../src/index'
import { RM, claim, person, relief, rules } from './helpers'

describe('only earlier years count against a limit over several years', () => {
  it.each([
    ['FOOD_COMPOSTER', 2025, 2026], ['FOOD_GRINDER', 2026, 2027], ['HOME_CCTV', 2026, 2027],
  ] as const)('%s: keeps the claim in %i and refuses the one in %i', (code, first, second) => {
    const at = (year: number, history: number[]) => relief(assess(rules(year),
      person(year, 100000, { history: { [code]: history }, claims: [claim(code, 800)] })), code).allowedSen
    expect(at(first, [second])).toBe(RM(800))
    expect(at(second, [first])).toBe(0)
  })
})

it('knows which claims earlier years can stop', () => {
  const codes = ['LIFESTYLE', 'ZAKAT', 'BREASTFEEDING', 'HOME_CCTV', 'TRAVEL_LEVY']
  expect(codes.filter(code => dependsOnHistory(rules(2026), code))).toEqual(['BREASTFEEDING', 'HOME_CCTV', 'TRAVEL_LEVY'])
})

describe('departure levy, two trips in a lifetime', () => {
  const levyIn = (year: number, history: number[]) => assess(rules(year),
    person(year, 100000, { history: { TRAVEL_LEVY: history }, claims: [claim('TRAVEL_LEVY', 20)] })).rebates.levySen
  it('counts the first two trips, whatever was claimed later', () => {
    expect(levyIn(2025, [2026, 2027])).toBe(RM(20))
    expect(levyIn(2026, [2025, 2027])).toBe(RM(20))
    expect(levyIn(2027, [2025, 2026])).toBe(0)
  })

  const pair = (historyA: Record<string, number[]>, historyB: Record<string, number[]>) => {
    const one = (history: Record<string, number[]>, levy: number) => {
      const p = person(2026, 60000, { maritalStatus: 'married', history, claims: levy ? [claim('TRAVEL_LEVY', levy)] : [] })
      return { ...p, facts: { ...p.facts, spouseHasIncome: true, spouseIsDisabled: false, livedWithSpouseAllYear: true } }
    }
    return compareHousehold(rules(2026), one(historyA, 150), one(historyB, 0)).joint
  }
  it('keeps each spouse’s own two trips on a joint return', () => {
    const joint = pair({ TRAVEL_LEVY: [2020] }, { TRAVEL_LEVY: [2021] })
    expect(joint.underA.rebates.levySen).toBe(RM(150))
    expect(joint.underB.rebates.levySen).toBe(RM(150))
    expect(pair({ TRAVEL_LEVY: [2019, 2020] }, { TRAVEL_LEVY: [] }).underA.rebates.levySen).toBe(0)
  })
  it('asks only for the spouse whose earlier trips are unknown', () => {
    expect(pair({ TRAVEL_LEVY: [] }, {}).underA.rebates.levySen).toBe(RM(150))
    expect(pair({}, { TRAVEL_LEVY: [] }).underA.claims[0]?.status).toBe('needsInfo')
  })
})

it.each([
  ['BREASTFEEDING', 2026, [2025], true], ['BREASTFEEDING', 2026, [2024], false], ['BREASTFEEDING', 2026, [2026, 2027], false],
  ['HOME_CCTV', 2027, [2026], true], ['TRAVEL_LEVY', 2026, [2020], false], ['TRAVEL_LEVY', 2026, [2020, 2020], true],
  ['LIFESTYLE', 2026, [2025], false],
] as const)('%s in %i after claims in %j: already used up is %s', (code, year, claimed, stops) => {
  expect(historyStops(rules(year), code, [...claimed])).toBe(stops)
})

describe('earlier claims on a joint return', () => {
  const cameras = (historyA: Record<string, number[]>, historyB: Record<string, number[]>) => {
    const one = (history: Record<string, number[]>, amount: number) => {
      const p = person(2027, 60000, { maritalStatus: 'married', history, claims: amount ? [claim('HOME_CCTV', amount)] : [] })
      return { ...p, facts: { ...p.facts, spouseHasIncome: true, spouseIsDisabled: false, livedWithSpouseAllYear: true } }
    }
    const { underA, underB } = compareHousehold(rules(2027), one(historyA, 900), one(historyB, 0)).joint
    return [relief(underA, 'HOME_CCTV').allowedSen, relief(underB, 'HOME_CCTV').allowedSen]
  }
  it('does not wait for a spouse who has not claimed the relief', () => {
    expect(cameras({ HOME_CCTV: [] }, {})).toEqual([RM(900), RM(900)])
  })
  it('waits for the spouse who has, and still sees a claim that used it up', () => {
    expect(cameras({}, { HOME_CCTV: [] })).toEqual([0, 0])
    expect(cameras({ HOME_CCTV: [] }, { HOME_CCTV: [2026] })).toEqual([0, 0])
  })
})

it('trusts what each spouse says about their own disability on a joint return', () => {
  const one = (selfIsDisabled: boolean | null, spouseIsDisabled: boolean | null) => {
    const p = person(2026, 60000, { maritalStatus: 'married' })
    return { ...p, facts: { ...p.facts, selfIsDisabled, spouseIsDisabled, spouseHasIncome: true, livedWithSpouseAllYear: true } }
  }
  const agreed = compareHousehold(rules(2026), one(false, true), one(true, false)).joint
  const conflict = compareHousehold(rules(2026), one(false, false), one(true, false)).joint
  const unanswered = compareHousehold(rules(2026), one(false, true), one(null, false)).joint
  const none = compareHousehold(rules(2026), one(false, false), one(false, false)).joint
  expect(agreed.underASen).toBeLessThan(none.underASen)
  expect([conflict.underASen, conflict.underBSen]).toEqual([agreed.underASen, agreed.underBSen])
  expect([unanswered.underASen, unanswered.underBSen]).toEqual([agreed.underASen, agreed.underBSen])
})
