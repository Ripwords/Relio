import { describe, expect, it } from 'vitest'
import { compareHousehold, type Claim } from '../src/index'
import { RM, claim, person, rules } from './helpers'

const married = (salary: number, claims: Claim[] = []) => {
  const p = person(2026, salary, { maritalStatus: 'married', claims })
  return { ...p, facts: { ...p.facts, spouseHasIncome: true, spouseIsDisabled: false, livedWithSpouseAllYear: true } }
}

describe('which spouse a shared relief is better with', () => {
  it('says nothing when the claim is already with the spouse who saves more', () => {
    expect(compareHousehold(rules(2026), married(150000, [claim('SSPN', 8000)]), married(40000)).betterClaims).toEqual([])
  })
  it('names the other spouse and the exact saving when they pay a higher rate', () => {
    const low = married(40000, [claim('SSPN', 8000)])
    const high = married(150000)
    const r = compareHousehold(rules(2026), low, high)
    const moved = compareHousehold(rules(2026), married(40000), married(150000, [claim('SSPN', 8000)]))
    expect(r.betterClaims).toEqual([{ code: 'SSPN', to: 'b', savingSen: r.separate.totalSen - moved.separate.totalSen }])
    expect(r.betterClaims[0]?.savingSen).toBeGreaterThan(RM(500))
  })
  it('says nothing about a relief nobody claimed, or one both claimed', () => {
    expect(compareHousehold(rules(2026), married(40000), married(150000)).betterClaims).toEqual([])
    expect(compareHousehold(rules(2026), married(40000, [claim('SSPN', 100)]), married(150000, [claim('SSPN', 100)])).betterClaims).toEqual([])
  })
  it('leaves personal reliefs alone', () => {
    expect(compareHousehold(rules(2026), married(40000, [claim('LIFESTYLE', 2500)]), married(150000)).betterClaims).toEqual([])
  })
})
