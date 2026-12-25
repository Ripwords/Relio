import { flattenReliefs } from '@relio/tax-rules'
import { expect, it } from 'vitest'
import { calculate } from '../src/assess'
import { assess, compareHousehold, type ReliefResult, type YearInput } from '../src/index'
import { RM, child, claim, person, rules } from './helpers'

/** Small seeded generator, so a failure repeats. */
function random(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

function household(seed: number): YearInput {
  const next = random(seed)
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T
  const maybe = () => pick([true, false, null])
  const year = pick([2023, 2024, 2025, 2026, 2027])
  const kids = Array.from({ length: Math.floor(next() * 4) }, (_, i) => child(`k${i}`, `${year - Math.floor(next() * 25)}-0${1 + i}-01`, {
    isDisabled: maybe(), education: pick(['none', 'preTertiary', 'tertiaryLocal', null]), isMarried: pick([false, null]),
  }))
  const codes = flattenReliefs(rules(year).reliefs).filter(r => !r.automatic && r.claimable !== false).map(r => r.code)
  const base = person(year, Math.round(next() * 300000), {
    maritalStatus: pick(['single', 'married', 'divorced', null]), dependents: kids,
    history: pick<Record<string, number[]>>([{}, { BREASTFEEDING: [year - 1] }]),
    claims: Array.from({ length: 12 }, () => claim(pick([...codes, 'ZAKAT', 'DONATION_APPROVED']), Math.round(next() * 9000),
      { claimant: pick(['self', 'spouse', 'child', 'parent', null]), dependentId: pick([null, kids[0]?.id ?? null]) })),
  })
  return { ...base, facts: { ...base.facts, spouseHasIncome: maybe(), spouseIsDisabled: maybe(), propertyIsFirstHome: maybe() } }
}

it('holds for 2,000 random households', () => {
  for (let seed = 1; seed <= 2000; seed++) {
    const input = household(seed)
    const r = assess(rules(input.year), input)
    const check = (x: ReliefResult, aboveLeft: number): void => {
      const where = `seed ${seed} ${x.code}`
      expect(x.allowedSen, where).toBeGreaterThanOrEqual(0)
      expect(x.allowedSen, where).toBeLessThanOrEqual(x.capSen ?? 0)
      expect(x.leftSen, where).toBeGreaterThanOrEqual(0)
      expect(x.leftSen, where).toBeLessThanOrEqual(aboveLeft)
      expect(x.savesSen, where).toBeGreaterThanOrEqual(0)
      expect(x.couldSaveSen, where).toBeGreaterThanOrEqual(0)
      expect(Number.isInteger(x.allowedSen), where).toBe(true)
      if (x.status === 'notEligible') expect(x.leftSen, where).toBe(0)
      if (x.status === 'needsInfo') expect(x.missing.length + x.children.length, where).toBeGreaterThan(0)
      for (const c of x.children) check(c, x.capSen === null ? 0 : x.capSen - x.allowedSen)
    }
    for (const x of r.reliefs) check(x, Infinity)
    expect(r.taxSen).toBeGreaterThanOrEqual(0)
    expect(r.claims).toHaveLength(input.claims.length)
    const better = calculate(rules(input.year), { ...input, claims: [...input.claims, claim('PRS_ANNUITY', 500)] })
    expect(better.taxSen, `seed ${seed}`).toBeLessThanOrEqual(r.taxSen)
  }
}, 30_000)

it('never recommends a household position worse than the current one', () => {
  for (let seed = 1; seed <= 150; seed++) {
    const a = { ...household(seed), year: 2026, maritalStatus: 'married' as const }
    const b = { ...household(seed + 5000), year: 2026, maritalStatus: 'married' as const, dependents: a.dependents }
    const r = compareHousehold(rules(2026), a, b)
    expect(r.best.totalSen, `seed ${seed}`).toBeLessThanOrEqual(r.currentSen)
    const swapped = compareHousehold(rules(2026), b, a)
    expect(swapped.best.totalSen, `seed ${seed}`).toBe(r.best.totalSen)
  }
}, 30_000)

it('rejects a negative claim', () => {
  expect(() => assess(rules(2026), person(2026, 1000, { claims: [{ ...claim('SSPN', 1), amountSen: RM(-1) }] }))).toThrow()
})
