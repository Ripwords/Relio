import { describe, expect, it } from 'vitest'
import { findRelief, flattenReliefs, ruleSetSchema, ruleYears, rulesFor, type RuleSet } from '../src/index'

const get = (year: number): RuleSet => {
  const r = rulesFor(year)
  if (!r) throw new Error(String(year))
  return r
}
const cap = (year: number, code: string): number | null => {
  const c = findRelief(get(year), code)?.cap
  return c && c.kind !== 'byPropertyPrice' ? c.sen / 100 : null
}

describe('rule files', () => {
  it('cover YA2023 to YA2027 and nothing else', () => {
    expect(ruleYears()).toEqual([2023, 2024, 2025, 2026, 2027])
    expect(rulesFor(2022)).toBeNull()
  })
  it('mark only YA2027 as not yet law', () => {
    expect(ruleYears().filter(y => get(y).status !== 'law')).toEqual([2027])
  })
  it.each([
    ['SELF_AND_DEPENDENTS', [9000, 9000, 9000, 9000, 12000]],
    ['DISABLED_SELF', [6000, 6000, 7000, 7000, 7000]],
    ['DISABLED_SPOUSE', [5000, 5000, 6000, 6000, 6000]],
    ['CHILD_DISABLED', [6000, 6000, 8000, 8000, 8000]],
    ['MEDICAL_LEARNDIS', [4000, 4000, 6000, 10000, 10000]],
    ['INSURANCE_EDU_MEDICAL', [3000, 3000, 4000, 4000, 4000]],
    ['LIFESTYLE_SPORTS', [500, 1000, 1000, 1000, 1000]],
    ['PARENTS_CHECKUP', [null, 1000, 1000, 1000, 1000]],
    ['MEDICAL_DENTAL', [null, 1000, 1000, 1000, 1000]],
    ['TOURISM', [null, null, null, 1000, 1000]],
    ['EDUCATION_UPSKILL', [2000, 2000, 2000, 2000, null]],
    ['FOOD_COMPOSTER', [null, null, 2500, 2500, 2500]],
    ['HOME_CCTV', [null, null, null, 2500, 2500]],
    ['MEDICAL_POSTNATAL', [null, null, null, null, 3000]],
  ])('%s limits by year', (code, expected) => {
    // Checked by hand for revision 1. A later revision comes from an approved draft and is pinned by its hash.
    const first = (_: unknown, i: number): boolean => get(ruleYears()[i]!).revision === 1
    expect(ruleYears().map(y => cap(y, code)).filter(first)).toEqual(expected.filter(first))
  })
  it('describe reliefs in readable words, with a source for each', () => {
    for (const y of ruleYears()) for (const r of flattenReliefs(get(y).reliefs)) {
      expect(r.name, r.code).not.toMatch(/_|undefined/)
      expect(get(y).sources[r.source], r.code).toBeDefined()
    }
  })
  it('refuse duplicate codes, unknown sources and disordered bands', () => {
    const base = get(2026)
    const first = base.reliefs[0]!
    expect(ruleSetSchema.safeParse({ ...base, reliefs: [first, first] }).success).toBe(false)
    expect(ruleSetSchema.safeParse({ ...base, reliefs: [{ ...first, source: 'nowhere' }] }).success).toBe(false)
    expect(ruleSetSchema.safeParse({ ...base, bands: [...base.bands].reverse() }).success).toBe(false)
  })
})
