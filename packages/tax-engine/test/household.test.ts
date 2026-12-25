import { describe, expect, it } from 'vitest'
import { compareHousehold, type YearInput } from '../src/index'
import { RM, child, claim, person, rules } from './helpers'

const couple = (year: number, a: number, b: number, over = {}) => {
  const make = (salary: number) => {
    const p = person(year, salary, { maritalStatus: 'married', ...over })
    return { ...p, facts: { ...p.facts, spouseHasIncome: true, spouseIsDisabled: false, livedWithSpouseAllYear: true } }
  }
  return [make(a), make(b)] as const
}

describe('joint against separate, YA2026', () => {
  it.each([
    [100000, 5000, 7690, 7880, 'separate'],
    [100000, 20000, 7690, 11150, 'separate'],
    [60000, 60000, 3220, 11150, 'separate'],
    [40000, 5000, 80, 0, 'joint'],
  ] as const)('RM%i and RM%i', (a, b, separate, joint, best) => {
    const r = compareHousehold(rules(2026), ...couple(2026, a, b))
    expect(r.separate.totalSen).toBe(RM(separate))
    expect(r.joint.underASen).toBe(RM(joint))
    expect(r.best.kind).toBe(best)
  })
  it('does not offer joint assessment when a spouse has no income or they lived apart', () => {
    expect(compareHousehold(rules(2026), ...couple(2026, 100000, 0)).joint.available).toBe(false)
    const [a, b] = couple(2026, 40000, 5000)
    const r = compareHousehold(rules(2026), { ...a, facts: { ...a.facts, livedWithSpouseAllYear: false } }, b)
    expect(r.joint.available).toBe(false)
    expect(r.best.kind).toBe('separate')
  })
})

describe('who claims each child', () => {
  it('puts the child with the spouse who saves more', () => {
    const kids = { dependents: [child('k', '2015-02-01')] }
    const r = compareHousehold(rules(2026), ...couple(2026, 60000, 150000, kids))
    expect(r.separate.children).toEqual({ k: 'b' })
  })
  it('keeps the current split when nothing is saved by moving', () => {
    const [a, b] = couple(2026, 90000, 90000)
    const r = compareHousehold(rules(2026),
      { ...a, dependents: [child('k', '2015-02-01', { sharePercent: 0 })] },
      { ...b, dependents: [child('k', '2015-02-01', { sharePercent: 100 })] })
    expect(r.separate.children).toEqual({ k: 'b' })
    expect(r.savingSen).toBe(0)
  })
  it('reports a one-spouse relief claimed by both', () => {
    const [a, b] = couple(2026, 90000, 90000)
    const r = compareHousehold(rules(2026), { ...a, claims: [claim('SSPN', 1000)] }, { ...b, claims: [claim('SSPN', 500)] })
    expect(r.claimedByBoth).toEqual(['SSPN'])
  })
  it('uses one set of limits when assessed together', () => {
    const [a, b] = couple(2026, 40000, 5000)
    const r = compareHousehold(rules(2026),
      { ...a, claims: [claim('LIFESTYLE', 2500)] }, { ...b, claims: [claim('LIFESTYLE', 2500)] })
    expect(r.joint.underA?.reliefs.find(x => x.code === 'LIFESTYLE')?.allowedSen).toBe(RM(2500))
  })
})

describe('advice about shared and unclaimed children', () => {
  const pair = (a: number, b: number, shareA: number, shareB: number): [YearInput, YearInput] => {
    const [x, y] = couple(2026, a, b)
    return [
      { ...x, dependents: [child('k', '2015-02-01', { sharePercent: shareA })] },
      { ...y, dependents: [child('k', '2015-02-01', { sharePercent: shareB })] },
    ]
  }
  it.each([[50, 50], [0, 0], [100, 0]])('moves a child shared %i/%i to the spouse who saves more, from either side', (shareA, shareB) => {
    const [a, b] = pair(60000, 168000, shareA, shareB)
    const one = compareHousehold(rules(2026), a, b)
    const other = compareHousehold(rules(2026), b, a)
    expect(one.moves).toEqual({ k: 'b' })
    expect(other.moves).toEqual({ k: 'a' })
    expect(one.savingSen).toBeGreaterThan(0)
    expect(other.savingSen).toBe(one.savingSen)
  })
  it('leaves an equal split alone when moving it saves nothing', () => {
    const r = compareHousehold(rules(2026), ...pair(90000, 90000, 50, 50))
    expect(r.moves).toEqual({})
    expect(r.savingSen).toBe(0)
  })
  it('leaves a child alone when someone outside the marriage has the rest', () => {
    expect(compareHousehold(rules(2026), ...pair(60000, 168000, 50, 0)).moves).toEqual({})
  })
})
