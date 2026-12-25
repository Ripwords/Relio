import { describe, expect, it } from 'vitest'
import { assess, compareHousehold, dependsOnHistory } from '../src/index'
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
