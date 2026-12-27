import { describe, expect, it } from 'vitest'
import { changesSince, findRelief, flattenReliefs, ruleSetSchema, ruleYears, rulesFor, type RuleSet } from '../src/index'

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
    // Checked by hand up to revision 2. A later revision comes from an approved draft and is pinned by its hash.
    // Revision 3 of 2027 changed no figure: it added what the Act must say, so it is checked too.
    const checked = (_: unknown, i: number): boolean => get(ruleYears()[i]!).revision <= (ruleYears()[i] === 2027 ? 3 : 2)
    expect(ruleYears().map(y => cap(y, code)).filter(checked)).toEqual(expected.filter(checked))
  })
  it('describe reliefs in readable words, with a source for each', () => {
    for (const y of ruleYears()) for (const r of flattenReliefs(get(y).reliefs)) {
      expect(r.name, r.code).not.toMatch(/_|undefined/)
      expect(get(y).sources[r.source], r.code).toBeDefined()
    }
  })
  it.each(ruleYears())('say in %i which premiums count', (year) => {
    const life = findRelief(get(year), 'LIFE_INSURANCE')
    const medical = findRelief(get(year), 'INSURANCE_EDU_MEDICAL')
    expect(medical?.covers).toMatch(/Medical cards.*critical illness.*education/)
    expect(medical?.notes).toMatch(/60%.*Waiver.*travel.*12 months.*13 and 25/)
    expect(/under 18/.test(`${life?.notes} ${medical?.notes}`)).toBe(year >= 2026)
    expect(life?.notes).toMatch(/riders go under education and medical/)
  })
  it('say for a year that is not yet law which Act makes it law, and what that Act must hold', () => {
    const { law, ...rest } = get(2027)
    expect(law?.act).toBe('Finance Act 2026')
    expect(law?.phrases).toContainEqual({ about: 'self relief of RM12,000', text: 'twelve thousand ringgit' })
    expect(ruleSetSchema.safeParse(rest).success).toBe(false)
    expect(ruleSetSchema.safeParse({ ...rest, status: 'law' }).success).toBe(true)
    const withLaw = (changed: object) => ruleSetSchema.safeParse({ ...rest, law: { ...law, ...changed } }).success
    expect(withLaw({})).toBe(true)
    expect(withLaw({ act: 'Finance Bill 2026' })).toBe(false)
    expect(withLaw({ phrases: [] })).toBe(false)
    expect(withLaw({ phrases: [{ about: 'self relief', text: 'RM12,000' }] })).toBe(false)
  })
  it('refuse duplicate codes, unknown sources and disordered bands', () => {
    const base = get(2026)
    const first = base.reliefs[0]!
    expect(ruleSetSchema.safeParse({ ...base, reliefs: [first, first] }).success).toBe(false)
    expect(ruleSetSchema.safeParse({ ...base, reliefs: [{ ...first, source: 'nowhere' }] }).success).toBe(false)
    expect(ruleSetSchema.safeParse({ ...base, bands: [...base.bands].reverse() }).success).toBe(false)
  })
})

describe('SSPN education savings', () => {
  // LHDN Public Ruling 5/2026, paragraph 6.9.3(b), for the years of assessment 2025 to 2027 only.
  it.each([2025, 2026, 2027])('says in %i that money taken out for higher studies is not subtracted', (year) => {
    const sspn = findRelief(get(year), 'SSPN')!
    expect(sspn.covers).toBe('Money put in during the year, minus money taken out. Money taken out to pay for a child’s studies at diploma level or above is not subtracted.')
    expect(sspn.notes).toContain('minus what you took out for anything other than a child’s diploma or degree studies')
    expect(sspn.cap).toEqual({ kind: 'fixed', sen: 800_000 })
    expect(get(year).sources[sspn.source]?.title).toBe('LHDN Public Ruling 5/2026')
    expect(changesSince(get(year), get(year).revision - 1)).toEqual(['SSPN education savings now says that money taken out for a child’s diploma or degree studies is not subtracted.'])
  })
  it.each([2023, 2024])('still subtracts every withdrawal in %i', (year) => {
    expect(findRelief(get(year), 'SSPN')!.covers).toBe('Money put in during the year, minus money taken out.')
  })
})

describe('what changed since a revision', () => {
  it('is listed oldest first', () => {
    const later = { ...get(2026), revision: 3, changes: ['c'], earlier: [{ revision: 1, changes: ['a'] }, { revision: 2, changes: ['b'] }] }
    expect(changesSince(later, 1)).toEqual(['b', 'c'])
    expect(changesSince(later, 2)).toEqual(['c'])
    expect(changesSince(later, 3)).toEqual([])
  })
})
