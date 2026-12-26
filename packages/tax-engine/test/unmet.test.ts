import { TRAVEL_LEVY, describeCondition } from '@relio/tax-rules'
import { describe, expect, it } from 'vitest'
import { assess, unmetConditions, type Claim, type YearInput } from '../src/index'
import { child, claim, person, rules } from './helpers'

const words = (input: YearInput, c: Claim): string[] => unmetConditions(rules(input.year), input, c).map(describeCondition)

describe('why a claim does not count', () => {
  const milk = claim('BREASTFEEDING', 500, { claimant: 'child', dependentId: 'a' })
  const older = child('a', '2022-05-01')

  it('names only the conditions that fail', () => {
    const input = person(2026, 90_000, { dependents: [older], history: { BREASTFEEDING: [] }, claims: [milk] })
    expect(words(input, milk)).toEqual(['the child is 2 or under at the end of the year'])
    expect(words({ ...input, history: { BREASTFEEDING: [2025] } }, milk)).toEqual([
      'the child is 2 or under at the end of the year', 'it is claimed at most once every 2 years',
    ])
  })

  it('says who the relief is for when it is for someone else', () => {
    const mine = { ...milk, claimant: 'self' as const, dependentId: null }
    expect(words(person(2026, 90_000, { history: { BREASTFEEDING: [] }, claims: [mine] }), mine)).toContain('it is for your child')
  })

  it('does not blame the relief when the person has no spouse', () => {
    const books = claim('LIFESTYLE', 500, { claimant: 'spouse' })
    expect(words(person(2026, 90_000, { claims: [books] }), books)).toEqual(['you are married'])
  })

  it('has nothing to say about a claim that counts, waits for an answer or has no conditions', () => {
    const young = person(2026, 90_000, { dependents: [child('a', '2025-05-01')], claims: [milk] })
    expect(words({ ...young, history: { BREASTFEEDING: [] } }, milk)).toEqual([])
    expect(words(young, milk)).toEqual([])
    expect(words(young, claim(TRAVEL_LEVY, 50))).toEqual([])
  })

  it('finds a reason for every claim refused for its conditions', () => {
    for (const year of [2023, 2024, 2025, 2026, 2027]) {
      const codes = rules(year).reliefs.flatMap(function all(r): string[] { return [...(r.automatic || r.claimable === false ? [] : [r.code]), ...(r.children ?? []).flatMap(all)] })
      for (const code of codes) for (const claimant of ['self', 'spouse', 'child', 'parent', 'grandparent'] as const) {
        const c = claim(code, 100, { claimant, dependentId: claimant === 'child' ? 'a' : null })
        const input = person(year, 90_000, { dependents: [older], claims: [c] })
        const refused = assess(rules(year), input).claims[0]?.status === 'ineligible'
        expect([year, code, claimant, words(input, c).length > 0]).toEqual([year, code, claimant, refused])
      }
    }
  })
})
