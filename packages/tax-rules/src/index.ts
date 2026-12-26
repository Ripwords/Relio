import ya2023 from '../data/ya-2023.json' with { type: 'json' }
import ya2024 from '../data/ya-2024.json' with { type: 'json' }
import ya2025 from '../data/ya-2025.json' with { type: 'json' }
import ya2026 from '../data/ya-2026.json' with { type: 'json' }
import ya2027 from '../data/ya-2027.json' with { type: 'json' }
import { ruleSetSchema, type ReliefRule, type RuleSet } from './schema'

export * from './schema'
export * from './draft'
export * from './premiums'

const byYear = new Map<number, RuleSet>(
  [ya2023, ya2024, ya2025, ya2026, ya2027].map((raw) => {
    const rules = ruleSetSchema.parse(raw)
    return [rules.year, rules]
  }),
)

export function ruleYears(): number[] {
  return [...byYear.keys()].sort((a, b) => a - b)
}

export function rulesFor(year: number): RuleSet | null {
  return byYear.get(year) ?? null
}

/** Codes claimed outside the relief list. */
export const DONATION_APPROVED = 'DONATION_APPROVED'
export const GIFT_GOVERNMENT = 'GIFT_GOVERNMENT'
export const ZAKAT = 'ZAKAT'
export const TRAVEL_LEVY = 'TRAVEL_LEVY'
export const otherClaimCodes = [DONATION_APPROVED, GIFT_GOVERNMENT, ZAKAT, TRAVEL_LEVY] as const

export function flattenReliefs(reliefs: ReliefRule[]): ReliefRule[] {
  return reliefs.flatMap(r => [r, ...flattenReliefs(r.children ?? [])])
}

export function findRelief(rules: RuleSet, code: string): ReliefRule | null {
  return flattenReliefs(rules.reliefs).find(r => r.code === code) ?? null
}
