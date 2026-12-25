import { flattenReliefs, type RuleSet } from '@relio/tax-rules'
import { assess } from './assess'
import type { Assessment, Claim, Dependent, Missing, ReliefResult, YearInput } from './types'

export type Spouse = 'a' | 'b'

export interface HouseholdResult {
  /** Both returns exactly as recorded now. */
  currentSen: number
  separate: { totalSen: number, children: Record<string, Spouse>, a: Assessment, b: Assessment }
  joint: {
    /** Null until `missing` is answered. */
    available: boolean | null
    missing: Missing[]
    underASen: number
    underBSen: number
    underA: Assessment
    underB: Assessment
  }
  best: { kind: 'separate', totalSen: number } | { kind: 'joint', totalSen: number, under: Spouse }
  savingSen: number
  /** Reliefs only one spouse may claim that both have claimed. */
  claimedByBoth: string[]
  /** Reliefs one spouse has claimed that would save more on the other's separate return. */
  betterClaims: { code: string, to: Spouse, savingSen: number }[]
}

/** Trying every split doubles per child, so very large families keep the rest as recorded. */
const MAX_MOVED = 10

function withShares(input: YearInput, children: Dependent[], shares: Map<string, number>): YearInput {
  return { ...input, dependents: children.map(c => ({ ...c, sharePercent: shares.get(c.id) ?? 0 })) }
}

function combine(main: YearInput, other: YearInput, children: Dependent[]): YearInput {
  const swap = (c: Claim): Claim => ({
    ...c, claimant: c.claimant === 'self' ? 'spouse' : c.claimant === 'spouse' ? 'self' : c.claimant,
  })
  const history: Record<string, number[]> = {}
  for (const code of Object.keys(main.history)) {
    const theirs = other.history[code]
    if (theirs) history[code] = [...new Set([...(main.history[code] ?? []), ...theirs])]
  }
  const owner = main.property.agreementDate !== null || main.property.priceSen !== null ? main : other
  const bothOwn = main.property.priceSen !== null && other.property.priceSen !== null
  return {
    ...main,
    joint: true,
    income: {
      employmentSen: main.income.employmentSen + other.income.employmentSen,
      businessSen: Math.max(0, main.income.businessSen) + Math.max(0, other.income.businessSen),
      otherSen: main.income.otherSen + other.income.otherSen,
    },
    facts: {
      ...main.facts,
      spouseIsDisabled: main.facts.spouseIsDisabled ?? other.facts.selfIsDisabled,
      propertyIsFirstHome: owner.facts.propertyIsFirstHome,
      propertyIsRentedOut: owner.facts.propertyIsRentedOut,
    },
    property: {
      ...owner.property,
      sharePercent: bothOwn
        ? Math.min(100, main.property.sharePercent + other.property.sharePercent)
        : owner.property.sharePercent,
    },
    history,
    dependents: children,
    claims: [...main.claims, ...other.claims.map(swap)],
  }
}

export function compareHousehold(rules: RuleSet, a: YearInput, b: YearInput): HouseholdResult {
  const shareIn = (input: YearInput, id: string): number => input.dependents.find(d => d.id === id)?.sharePercent ?? 0
  const children = [...new Map([...b.dependents, ...a.dependents].map(d => [d.id, d])).values()]
    .map(d => ({ ...d, sharePercent: Math.min(100, shareIn(a, d.id) + shareIn(b, d.id)) }))

  // Two full claims for one child is not a real position, so it starts with the first spouse.
  const sharesA = new Map(children.map(c => [c.id, shareIn(a, c.id)]))
  const sharesB = new Map(children.map(c => [c.id, Math.min(shareIn(b, c.id), 100 - shareIn(a, c.id))]))
  const currentSen = assess(rules, withShares(a, children, sharesA)).taxSen
    + assess(rules, withShares(b, children, sharesB)).taxSen

  // A share below 100% means someone outside this marriage has the rest, so it stays where it is.
  const movable = children.filter(c => c.sharePercent === 100).slice(0, MAX_MOVED)
  const start = movable.reduce((bits, c, i) => bits | ((sharesB.get(c.id) ?? 0) > (sharesA.get(c.id) ?? 0) ? 1 << i : 0), 0)
  const trySplit = (bits: number, a: YearInput, b: YearInput): HouseholdResult['separate'] => {
    const toA = new Map(sharesA)
    const toB = new Map(sharesB)
    movable.forEach((c, i) => {
      const goesToB = (bits & (1 << i)) !== 0
      toA.set(c.id, goesToB ? 0 : 100)
      toB.set(c.id, goesToB ? 100 : 0)
    })
    const left = assess(rules, withShares(a, children, toA))
    const right = assess(rules, withShares(b, children, toB))
    const held = children.map((c): [string, Spouse] => [c.id, (toB.get(c.id) ?? 0) > (toA.get(c.id) ?? 0) ? 'b' : 'a'])
    return { totalSen: left.taxSen + right.taxSen, children: Object.fromEntries(held), a: left, b: right }
  }
  let bestBits = start
  let separate = trySplit(start, a, b)
  for (let bits = 0; bits < 1 << movable.length; bits++) {
    const candidate = trySplit(bits, a, b)
    if (candidate.totalSen < separate.totalSen) [separate, bestBits] = [candidate, bits]
  }

  const underA = assess(rules, combine(a, b, children))
  const underB = assess(rules, combine(b, a, children))
  const incomeOf = (x: YearInput): number => Object.values(x.income).reduce((n, v) => n + Math.max(0, v), 0)
  const lived = a.facts.livedWithSpouseAllYear === false || b.facts.livedWithSpouseAllYear === false
    ? false
    : a.facts.livedWithSpouseAllYear ?? b.facts.livedWithSpouseAllYear
  const available = incomeOf(a) > 0 && incomeOf(b) > 0 ? lived : false
  const joint: HouseholdResult['joint'] = {
    available,
    missing: available === null ? [{ key: 'livedWithSpouseAllYear' }] : [],
    underASen: underA.taxSen, underBSen: underB.taxSen, underA, underB,
  }

  const jointSen = Math.min(underA.taxSen, underB.taxSen)
  const best: HouseholdResult['best'] = available === true && jointSen < separate.totalSen
    ? { kind: 'joint', totalSen: jointSen, under: underB.taxSen < underA.taxSen ? 'b' : 'a' }
    : { kind: 'separate', totalSen: separate.totalSen }

  const oneOnly = new Set(flattenReliefs(rules.reliefs).filter(r => r.oneSpouseOnly && !r.automatic).map(r => r.code))
  const claimedOnce = (list: ReliefResult[]): string[] => list.flatMap(r =>
    oneOnly.has(r.code) ? (r.allowedSen > 0 ? [r.code] : []) : claimedOnce(r.children))
  const claimedB = new Set(claimedOnce(separate.b.reliefs))

  const betterClaims = [...oneOnly].flatMap((code): HouseholdResult['betterClaims'] => {
    const ofA = a.claims.filter(c => c.code === code)
    const ofB = b.claims.filter(c => c.code === code)
    if ((ofA.length > 0) === (ofB.length > 0)) return []
    const without = (input: YearInput): Claim[] => input.claims.filter(c => c.code !== code)
    const moved = trySplit(bestBits, { ...a, claims: [...without(a), ...ofB] }, { ...b, claims: [...without(b), ...ofA] })
    const saving = separate.totalSen - moved.totalSen
    return saving > 0 ? [{ code, to: ofA.length ? 'b' : 'a', savingSen: saving }] : []
  })

  return {
    betterClaims, currentSen, separate, joint, best,
    savingSen: Math.max(0, currentSen - best.totalSen),
    claimedByBoth: claimedOnce(separate.a.reliefs).filter(code => claimedB.has(code)),
  }
}
