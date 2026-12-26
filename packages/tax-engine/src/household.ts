import { flattenReliefs, type RuleSet } from '@relio/tax-rules'
import { assess, beforeReliefs, calculate, levyClaims } from './assess'
import type { Assessment, Claim, Dependent, Missing, ReliefResult, YearInput } from './types'

export type Spouse = 'a' | 'b'

export interface HouseholdResult {
  /** Both returns exactly as recorded now. */
  currentSen: number
  separate: { totalSen: number, children: Record<string, Spouse>, a: Assessment, b: Assessment }
  /** Children who should be claimed in full by this spouse instead of as recorded. */
  moves: Record<string, Spouse>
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

/** Every child multiplies the arrangements to try, so very large families keep the rest as recorded. */
const MAX_ARRANGEMENTS = 1024

/** Who claims each child in one arrangement. A child not listed stays as recorded. */
type Moves = Map<string, Spouse>

function arrangements(children: { id: string, options: Spouse[] }[]): Moves[] {
  return children.reduce<Moves[]>((list, { id, options }) =>
    list.length * (options.length + 1) > MAX_ARRANGEMENTS
      ? list
      : list.flatMap(moves => [moves, ...options.map(to => new Map(moves).set(id, to))]), [new Map()])
}

function withShares(input: YearInput, children: Dependent[], shares: Map<string, number>): YearInput {
  return { ...input, dependents: children.map(c => ({ ...c, sharePercent: shares.get(c.id) ?? 0 })) }
}

function combine(rules: RuleSet, main: YearInput, other: YearInput, children: Dependent[]): YearInput {
  const [mine, theirs] = [beforeReliefs(rules, main), beforeReliefs(rules, other)]
  const swap = (c: Claim): Claim => ({
    ...c, claimant: c.claimant === 'self' ? 'spouse' : c.claimant === 'spouse' ? 'self' : c.claimant,
  })
  const history: Record<string, number[]> = {}
  for (const code of new Set([main, other].flatMap(x => Object.keys(x.history)))) {
    // Only a spouse who claims it has to have answered.
    const claiming = [main, other].filter(x => x.claims.some(c => c.code === code))
    if ((claiming.length ? claiming : [main, other]).some(x => !x.history[code])) continue
    history[code] = [...new Set([...main.history[code] ?? [], ...other.history[code] ?? []])]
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
    // Each spouse's loss and donations stay with their own income. Only what remains is added together.
    beforeReliefs: {
      incomeSen: mine.incomeSen + theirs.incomeSen,
      lossSen: mine.lossSen + theirs.lossSen,
      donations: {
        claimedSen: mine.donations.claimedSen + theirs.donations.claimedSen,
        allowedSen: mine.donations.allowedSen + theirs.donations.allowedSen,
      },
    },
    facts: {
      ...main.facts,
      // What each says about themselves comes before what the other said about them.
      selfIsDisabled: main.facts.selfIsDisabled ?? other.facts.spouseIsDisabled,
      spouseIsDisabled: other.facts.selfIsDisabled ?? main.facts.spouseIsDisabled,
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

  // A share between 0% and 100% means someone outside this marriage has the rest, so it stays where it is.
  const movable = children.filter(c => c.sharePercent === 100 || c.sharePercent === 0).map(({ id }) => ({
    id,
    options: [...sharesA.get(id) === 100 ? [] : ['a' as const], ...sharesB.get(id) === 100 ? [] : ['b' as const]],
  }))
  const inputsFor = (moves: Moves, a: YearInput, b: YearInput): [YearInput, YearInput] => {
    const claimedBy = (who: Spouse, recorded: Map<string, number>) => new Map(children.map(({ id }) => {
      const to = moves.get(id)
      return [id, to ? (to === who ? 100 : 0) : recorded.get(id) ?? 0]
    }))
    return [withShares(a, children, claimedBy('a', sharesA)), withShares(b, children, claimedBy('b', sharesB))]
  }
  const totalFor = (moves: Moves, a: YearInput, b: YearInput): number =>
    inputsFor(moves, a, b).reduce((total, input) => total + calculate(rules, input).taxSen, 0)

  const asRecorded: Moves = new Map()
  const currentSen = totalFor(asRecorded, a, b)
  const chosen = arrangements(movable)
    .map(moves => ({ moves, totalSen: totalFor(moves, a, b) }))
    .reduce((best, next) => next.totalSen < best.totalSen
      || (next.totalSen === best.totalSen && next.moves.size < best.moves.size) ? next : best)
  const [separateA, separateB] = inputsFor(chosen.moves, a, b)
  const separate: HouseholdResult['separate'] = {
    totalSen: chosen.totalSen,
    children: Object.fromEntries(children.map((c): [string, Spouse] =>
      [c.id, shareIn(separateB, c.id) > shareIn(separateA, c.id) ? 'b' : 'a'])),
    a: assess(rules, separateA),
    b: assess(rules, separateB),
  }

  const levies = [...levyClaims(a), ...levyClaims(b)]
  const underA = assess(rules, combine(rules, a, b, children), levies)
  const underB = assess(rules, combine(rules, b, a, children), levies)
  const incomeOf = (x: YearInput): number => {
    const { incomeSen, lossSen, donations } = beforeReliefs(rules, x)
    return incomeSen - lossSen - donations.allowedSen
  }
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
    const saving = separate.totalSen
      - totalFor(chosen.moves, { ...a, claims: [...without(a), ...ofB] }, { ...b, claims: [...without(b), ...ofA] })
    return saving > 0 ? [{ code, to: ofA.length ? 'b' : 'a', savingSen: saving }] : []
  })

  return {
    betterClaims, currentSen, separate, moves: Object.fromEntries(chosen.moves), joint, best,
    savingSen: Math.max(0, currentSen - best.totalSen),
    claimedByBoth: claimedOnce(separate.a.reliefs).filter(code => claimedB.has(code)),
  }
}
