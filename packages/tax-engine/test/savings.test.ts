import { flattenReliefs } from '@relio/tax-rules'
import { describe, expect, it } from 'vitest'
import { assess } from '../src/index'
import { RM, child, claim, person, relief, rules } from './helpers'

describe('a saving is the difference between two complete calculations', () => {
  const married = (spouseHasIncome: boolean | null) => {
    const p = person(2026, 43000, { maritalStatus: 'married' })
    return assess(rules(2026), { ...p, facts: { ...p.facts, spouseHasIncome, spouseIsDisabled: false } })
  }
  it('includes the RM400 spouse rebate', () => {
    expect(relief(married(false), 'SPOUSE').savesSen).toBe(RM(170))
    expect(relief(married(null), 'SPOUSE').couldSaveSen).toBe(RM(170))
    expect(relief(married(null), 'SPOUSE_ALIMONY').couldSaveSen).toBe(RM(170))
  })
  it('is nothing for a claim another claim would replace under the same limit', () => {
    const r = assess(rules(2026), person(2026, 109000, { claims: [claim('MEDICAL_SERIOUS', 10000), claim('MEDICAL_VACCINATION', 1000)] }))
    expect(relief(r, 'MEDICAL_VACCINATION').savesSen).toBe(0)
    expect(relief(r, 'MEDICAL_SERIOUS').savesSen).toBeGreaterThan(0)
  })
  it('lets voluntary EPF take the place of life insurance', () => {
    const p = person(2026, 109000, { claims: [claim('EPF_CONTRIBUTION', 4000), claim('LIFE_INSURANCE', 2000), claim('EPF_VOLUNTARY', 3000)] })
    expect(relief(assess(rules(2026), p), 'LIFE_INSURANCE').savesSen).toBe(0)
  })
  it('matches leaving the claims out, for every relief that is claimed', () => {
    const claims = flattenReliefs(rules(2026).reliefs).filter(r => !r.automatic && r.claimable !== false).map(r => claim(r.code, 700))
    const p = person(2026, 150000, { claims, dependents: [child('k', '2020-01-01')], history: {} })
    const full = assess(rules(2026), p)
    for (const r of flattenReliefs(rules(2026).reliefs).filter(r => !r.automatic && r.claimable !== false && !r.children?.length)) {
      const without = assess(rules(2026), { ...p, claims: claims.filter(c => c.code !== r.code) })
      expect(relief(full, r.code).savesSen, r.code).toBe(without.taxSen - full.taxSen)
    }
  })
})
