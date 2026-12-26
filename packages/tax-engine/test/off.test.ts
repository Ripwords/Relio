import type { ReliefRule, RuleSet } from '@relio/tax-rules'
import { flattenReliefs } from '@relio/tax-rules'
import { describe, expect, it } from 'vitest'
import { assess } from '../src/index'
import type { ReliefResult, YearInput } from '../src/index'
import { RM, child, claim, person, relief, rules } from './helpers'

function without(...codes: string[]): RuleSet {
  const copy = structuredClone(rules(2026))
  for (const r of flattenReliefs(copy.reliefs)) if (codes.includes(r.code)) r.off = true
  return copy
}
const rule = (code: string): ReliefRule => flattenReliefs(rules(2026).reliefs).find(r => r.code === code)!
const nothing: Partial<ReliefResult> = { status: 'notEligible', capSen: 0, claimedSen: 0, allowedSen: 0, leftSen: 0, savesSen: 0, couldSaveSen: 0, missing: [] }

describe('a relief that is switched off', () => {
  it('stays in the result but gives nothing, and says so on its claims', () => {
    const books = claim('LIFESTYLE', 1000)
    const input = person(2026, 90_000, { claims: [books] })
    const result = assess(without('LIFESTYLE'), input)
    expect(relief(result, 'LIFESTYLE')).toMatchObject({ ...nothing, name: rule('LIFESTYLE').name })
    expect(result.claims).toEqual([{ id: books.id, status: 'notInThisYear', missing: [] }])
    expect(result.taxSen).toBe(assess(rules(2026), person(2026, 90_000)).taxSen)
  })
  it('takes what is inside it along', () => {
    const inside = rule('CHILDCARE').children!.map(r => r.code)
    const little = child('a', '2023-05-01')
    const input = person(2026, 90_000, { dependents: [little], claims: inside.map(code => claim(code, 500, { claimant: 'child', dependentId: 'a' })) })
    expect(relief(assess(rules(2026), input), 'CHILDCARE').allowedSen).toBeGreaterThan(0)
    const result = assess(without('CHILDCARE'), input)
    for (const code of ['CHILDCARE', ...inside]) expect(relief(result, code), code).toMatchObject(nothing)
    expect(result.claims.map(c => c.status)).toEqual(inside.map(() => 'notInThisYear'))
  })
  it('leaves the rest of its heading alone when only one inside is off', () => {
    const [first, second] = rule('EV_CHARGING').children!.map(r => r.code) as [string, string]
    const input = person(2026, 90_000, { claims: [claim(first, 300), claim(second, 200)] })
    const result = assess(without(first), input)
    expect(relief(result, 'EV_CHARGING').allowedSen).toBe(relief(result, second).allowedSen)
    expect(relief(result, first)).toMatchObject(nothing)
  })
  it('lets a child have the next relief of the same group', () => {
    const input = person(2026, 90_000, { dependents: [child('a', '2005-05-01', { education: 'tertiaryLocal', isDisabled: true })] })
    const group = flattenReliefs(rules(2026).reliefs).filter(r => r.exclusive).sort((a, b) => b.exclusive!.priority - a.exclusive!.priority)
    const given = (set: RuleSet): string[] => group.map(r => r.code).filter(code => relief(assess(set, input), code).allowedSen > 0)
    const [best] = given(rules(2026))
    const [next, ...others] = given(without(best!))
    expect(next).toBeDefined()
    expect(next).not.toBe(best)
    expect(others).toEqual([])
  })
  it('neither fills nor is filled', () => {
    const input = person(2026, 90_000, { claims: [claim('EPF_VOLUNTARY', 5000)] })
    const targets = rule('EPF_VOLUNTARY').fillsInto!
    expect(relief(assess(without('EPF_VOLUNTARY'), input), 'EPF_VOLUNTARY')).toMatchObject(nothing)
    expect(relief(assess(without(targets[0]!), input), 'EPF_VOLUNTARY').capSen).toBe((rule(targets[1]!).cap as { sen: number }).sen)
    expect(relief(assess(without(...targets), input), 'EPF_VOLUNTARY')).toMatchObject({ capSen: 0, allowedSen: 0, leftSen: 0 })
  })
  it('takes the spouse rebate with the spouse relief', () => {
    const facts = { ...person(2026, 0).facts, spouseHasIncome: false, livedWithSpouseAllYear: true, spouseIsDisabled: false }
    const input: YearInput = person(2026, 44_000, { maritalStatus: 'married', facts })
    expect(assess(rules(2026), input).rebates.spouseSen).toBeGreaterThan(0)
    expect(assess(without('SPOUSE'), input).rebates.spouseSen).toBe(0)
    expect(relief(assess(without('SPOUSE'), input), 'SPOUSE').allowedSen).toBe(RM(0))
  })
})
