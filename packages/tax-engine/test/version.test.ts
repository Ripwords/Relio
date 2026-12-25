import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ENGINE_VERSION, assess, type YearInput } from '../src/index'
import { RM, child, person, rules } from './helpers'

const fixed = (year: number): YearInput => {
  const base = person(year, 128000, { maritalStatus: 'married' })
  return {
    ...base,
    facts: { ...base.facts, spouseHasIncome: false, spouseIsDisabled: false, propertyIsFirstHome: true, propertyIsRentedOut: false },
    property: { priceSen: RM(480000), agreementDate: '2025-08-01', firstInterestYear: 2025, sharePercent: 100 },
    dependents: [
      child('a', `${year - 7}-03-01`),
      child('b', `${year - 19}-03-01`, { education: 'tertiaryLocal' }),
      child('c', `${year - 16}-03-01`, { sharePercent: 50 }),
    ],
    claims: ([
      ['LIFESTYLE', 1820], ['LIFESTYLE_SPORTS', 1400], ['MEDICAL_SERIOUS', 6500], ['MEDICAL_CHECKUP', 900],
      ['EPF_CONTRIBUTION', 4600], ['LIFE_INSURANCE', 2100], ['SSPN', 3000], ['HOUSING_LOAN_INTEREST', 9100], ['SOCSO_EIS', 350],
    ] as const).map(([code, amount]) => ({ id: code, code, amountSen: RM(amount), claimant: 'self', dependentId: null })),
  }
}

/** Rebates, claims sharing one limit, unanswered facts and claims from other years. */
const lowIncome = (year: number): YearInput => ({
  ...person(year, 46000, { maritalStatus: 'married' }),
  history: { TRAVEL_LEVY: [year - 1, year + 1], BREASTFEEDING: [year - 1] },
  claims: ([
    ['MEDICAL_SERIOUS', 10000], ['MEDICAL_VACCINATION', 1000], ['TRAVEL_LEVY', 20], ['ZAKAT', 50],
  ] as const).map(([code, amount]) => ({ id: code, code, amountSen: RM(amount), claimant: 'self', dependentId: null })),
})

// Worked by hand: 9,000 self, 7,400 medical, 1,820, 1,000 sports, 3,000 SSPN, 4,000 spouse,
// 2,000 + 8,000 + 1,000 children, 6,100 EPF and life, 350 SOCSO, 7,000 housing = 50,670.
it('matches a YA2025 family worked out by hand', () => {
  const r = assess(rules(2025), fixed(2025))
  expect(r.reliefSen).toBe(RM(50670))
  expect(r.chargeableSen).toBe(RM(77330))
  expect(r.taxSen).toBe(RM(5092.7))
})

describe('fixed output', () => {
  it('changes only together with ENGINE_VERSION or a rule revision', () => {
    const all = [2023, 2024, 2025, 2026, 2027].map(y => [
      rules(y).revision, assess(rules(y), fixed(y)), assess(rules(y), lowIncome(y)),
    ])
    const hash = createHash('sha256').update(JSON.stringify(all)).digest('hex').slice(0, 16)
    expect({ engine: ENGINE_VERSION, hash }).toMatchInlineSnapshot(`
      {
        "engine": 2,
        "hash": "681712a2684a7380",
      }
    `)
  })
})
