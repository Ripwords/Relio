import {
  DONATION_APPROVED, GIFT_GOVERNMENT, TRAVEL_LEVY, ZAKAT, clausesOf, findRelief, flattenReliefs, offCodes, otherClaimCodes,
  type Predicate, type ReliefRule, type RuleSet,
} from '@relio/tax-rules'
import { couldQualify, evaluate, levyTripsLeft, uniqueMissing, type Subject, type Verdict } from './eligibility'
import type { Assessment, BandTax, BeforeReliefs, Claim, ClaimStatus, Missing, ReliefResult, YearInput } from './types'

const sum = (list: number[]): number => list.reduce((a, b) => a + b, 0)

/** One person's own income, loss and donations. The donation limit is a share of income before the loss. */
export function beforeReliefs(rules: RuleSet, { income, businessLossSen = 0, claims }: YearInput): BeforeReliefs {
  const totalOf = (code: string): number => sum(claims.filter(c => c.code === code).map(c => c.amountSen))
  const incomeSen = sum(Object.values(income).map(n => Math.max(0, n)))
  const lossSen = Math.min(incomeSen, Math.max(0, businessLossSen))
  const approved = totalOf(DONATION_APPROVED)
  const gifts = totalOf(GIFT_GOVERNMENT)
  return {
    incomeSen,
    lossSen,
    donations: {
      claimedSen: approved + gifts,
      allowedSen: Math.min(incomeSen - lossSen, Math.min(approved, share(incomeSen, rules.donations.capPercentOfIncome)) + gifts),
    },
  }
}
const share = (sen: number, percent: number): number => Math.round((sen * percent) / 100)

export function taxOnBands(bands: RuleSet['bands'], chargeableSen: number): number {
  const scaled = bands.reduce((total, band, i) => {
    const top = Math.min(chargeableSen, bands[i + 1]?.fromSen ?? Infinity)
    return total + Math.max(0, top - band.fromSen) * band.rateBp
  }, 0)
  return Math.round(scaled / 10_000)
}

/** Each band the chargeable income reaches, lowest first, with the part of it in that band and the tax on that part. */
export function taxByBand(bands: RuleSet['bands'], chargeableSen: number): BandTax[] {
  const reached = bands.flatMap((band, i): BandTax[] => {
    const toSen = bands[i + 1]?.fromSen ?? null
    const amountSen = Math.min(chargeableSen, toSen ?? Infinity) - band.fromSen
    return amountSen > 0 ? [{ fromSen: band.fromSen, toSen, rateBp: band.rateBp, amountSen, taxSen: Math.round(amountSen * band.rateBp / 10_000) }] : []
  })
  // Only the total is rounded when the tax is worked out, so the last band takes what rounding each one leaves over.
  const last = reached.at(-1)
  if (last) last.taxSen += taxOnBands(bands, chargeableSen) - reached.reduce((n, b) => n + b.taxSen, 0)
  return reached
}

export interface LevyClaim { id: string, amountSen: number, status: ClaimStatus, missing: Missing[] }

/** Which of one person's departure levies count. The lifetime limit is theirs alone, even on a joint return. */
export function levyClaims(input: YearInput): LevyClaim[] {
  const claimed = input.history[TRAVEL_LEVY]
  const tripsLeft = claimed ? levyTripsLeft(input.year, claimed) : 0
  return input.claims
    .filter(c => c.code === TRAVEL_LEVY)
    .sort((a, b) => b.amountSen - a.amountSen)
    .map(({ id, amountSen }, i) => claimed
      ? { id, amountSen, status: i < tripsLeft ? 'counted' : 'ineligible', missing: [] }
      : { id, amountSen, status: 'needsInfo', missing: [{ key: 'history', code: TRAVEL_LEVY }] })
}

/** A "what if" applied to a whole calculation, so every knock-on effect is included. */
interface Change {
  /** Leave this relief and everything under it out. */
  without?: string
  /** Extra allowed for each relief, still inside every limit above it. */
  extraSen?: Map<string, number>
}

/** Children already given a relief from each exclusive group. */
function exclusiveWinners(rules: RuleSet, input: YearInput, off: Set<string>): Map<string, string> {
  const winners = new Map<string, string>()
  const ranked = flattenReliefs(rules.reliefs)
    .flatMap(r => (r.exclusive && !off.has(r.code) ? [{ relief: r, ...r.exclusive }] : []))
    .sort((a, b) => b.priority - a.priority)
  for (const dependent of input.dependents) {
    for (const { relief, group } of ranked) {
      const key = `${group}|${dependent.id}`
      if (winners.has(key) || !relief.eligibility) continue
      const verdict = evaluate(relief.eligibility, input, { code: relief.code, claimant: 'child', dependent })
      if (verdict.value) winners.set(key, relief.code)
    }
  }
  return winners
}

type Judged = Claim & { verdict: Verdict }

function judge(claim: Claim, relief: ReliefRule, input: YearInput): Judged {
  if (claim.claimantUnavailable) return { ...claim, verdict: { value: false, missing: [] } }
  return { ...claim, verdict: relief.eligibility ? evaluate(relief.eligibility, input, subjectOf(claim, input)) : { value: true, missing: [] } }
}

const subjectOf = ({ code, claimant, dependentId }: Claim, input: YearInput): Subject =>
  ({ code, claimant, dependent: input.dependents.find(d => d.id === dependentId) ?? 'unspecified' })

/** The conditions of its relief that a claim fails. Empty when it counts, or could once a question is answered. */
export function unmetConditions(rules: RuleSet, input: YearInput, claim: Claim): Predicate[] {
  const subject = subjectOf(claim, input)
  return clausesOf(findRelief(rules, claim.code)?.eligibility)
    .map((of): Predicate => ({ op: 'any', of }))
    .filter(p => evaluate(p, input, subject).value === false)
    // The relief does cover a spouse. What fails is having one.
    .map(p => claim.claimant === 'spouse' && evaluate(p, { ...input, maritalStatus: 'married' }, subject).value === true
      ? { op: 'maritalStatus', in: ['married'] }
      : p)
}

function capOf(relief: ReliefRule, input: YearInput): number | null {
  const cap = relief.cap
  if (cap.kind === 'fixed') return cap.sen
  if (cap.kind === 'perDependent') return null
  const { priceSen, sharePercent } = input.property
  if (priceSen === null) return null
  return share(cap.tiers.find(t => priceSen <= t.maxPriceSen)?.sen ?? 0, sharePercent)
}

/** One complete calculation. `savesSen` and `couldSaveSen` stay 0: `assess` works them out. */
export function calculate(
  rules: RuleSet, input: YearInput, levies: LevyClaim[] = levyClaims(input), change: Change = {},
): Assessment {
  if (rules.year !== input.year) throw new Error(`Rules for ${rules.year} cannot assess ${input.year}`)

  const off = offCodes(rules)
  const ruleByCode = new Map(flattenReliefs(rules.reliefs).map(r => [r.code, r]))
  const without = change.without === undefined ? undefined : ruleByCode.get(change.without)
  const leftOut = new Set(without ? flattenReliefs([without]).map(r => r.code) : [])
  // What a child qualifies as is not a choice, so leaving out their relief does not hand them to a lower one.
  const winners = exclusiveWinners(rules, input, off)
  const judged = new Map<string, Judged[]>()
  const claims: Assessment['claims'] = []
  for (const claim of input.claims) {
    if (claim.amountSen < 0) throw new Error('A claim cannot be negative')
    const relief = ruleByCode.get(claim.code)
    if (relief && !off.has(relief.code) && !relief.automatic && relief.claimable !== false) {
      const result = judge(claim, relief, input)
      judged.set(claim.code, [...(judged.get(claim.code) ?? []), result])
      const { value, missing } = result.verdict
      claims.push({ id: claim.id, status: value === null ? 'needsInfo' : value ? 'counted' : 'ineligible', missing })
    }
    else if (!otherClaimCodes.some(code => code === claim.code)) {
      claims.push({ id: claim.id, status: 'notInThisYear', missing: [] })
    }
    else if (claim.code !== TRAVEL_LEVY) {
      claims.push({ id: claim.id, status: 'counted', missing: [] })
    }
  }

  const blank = (relief: ReliefRule): ReliefResult => ({
    code: relief.code, name: relief.name, automatic: relief.automatic === true, status: 'eligible',
    capSen: null, claimedSen: 0, allowedSen: 0, leftSen: 0, savesSen: 0, couldSaveSen: 0, missing: [], children: [],
  })

  const extraFor = (code: string): number => change.extraSen?.get(code) ?? 0

  function perDependent(relief: ReliefRule, eachSen: number): ReliefResult {
    const result = blank(relief)
    if (leftOut.has(relief.code)) return result
    const missing: Missing[] = []
    for (const dependent of input.dependents) {
      if (dependent.sharePercent === 0) continue
      const verdict = relief.eligibility
        ? evaluate(relief.eligibility, input, { code: relief.code, claimant: 'child', dependent })
        : { value: true, missing: [] }
      const winner = relief.exclusive && winners.get(`${relief.exclusive.group}|${dependent.id}`)
      if (verdict.value === true && (!relief.exclusive || winner === relief.code)) {
        result.allowedSen += share(eachSen, dependent.sharePercent)
      }
      else if (verdict.value === null) {
        // A relief ranked below one already given cannot add anything.
        const given = winner ? ruleByCode.get(winner) : undefined
        if (given?.exclusive && relief.exclusive && given.exclusive.priority > relief.exclusive.priority) continue
        const givenSen = given?.cap.kind === 'perDependent' ? given.cap.sen : 0
        result.leftSen += share(Math.max(0, eachSen - givenSen), dependent.sharePercent)
        missing.push(...verdict.missing)
      }
    }
    result.claimedSen = result.allowedSen
    result.allowedSen += extraFor(relief.code)
    result.capSen = result.allowedSen + result.leftSen
    result.missing = uniqueMissing(missing)
    result.status = missing.length ? 'needsInfo' : result.allowedSen > 0 ? 'eligible' : 'notEligible'
    return result
  }

  function compute(relief: ReliefRule): ReliefResult {
    if (off.has(relief.code)) return { ...blank(relief), status: 'notEligible', capSen: 0, children: (relief.children ?? []).map(compute) }
    if (relief.cap.kind === 'perDependent') return perDependent(relief, relief.cap.sen)
    const result = blank(relief)
    const capSen = capOf(relief, input)
    const own = leftOut.has(relief.code) ? [] : judged.get(relief.code) ?? []
    const groupOnly = relief.claimable === false
    const general = groupOnly ? null : couldQualify(relief.eligibility, input, relief.code)
    const counted = own.filter(c => c.verdict.value === true)
    const open = own.filter(c => c.verdict.value === null)

    result.children = (relief.children ?? []).map(compute)
    for (const filler of relief.children?.filter(c => c.fillsInto && !off.has(c.code)) ?? []) {
      const target = result.children.find(c => c.code === filler.code)
      if (!target) continue
      const room = sum(result.children
        .filter(c => filler.fillsInto?.includes(c.code))
        .map(c => (c.capSen ?? 0) - c.allowedSen))
      target.capSen = room
      target.allowedSen = Math.min(target.claimedSen, room)
      target.leftSen = room - target.allowedSen
    }

    const claimedSen = extraFor(relief.code) + (relief.automatic
      ? (general?.value === true && !leftOut.has(relief.code) ? capSen ?? 0 : 0)
      : sum(counted.map(c => c.amountSen)))
    result.capSen = capSen
    result.claimedSen = claimedSen + sum(result.children.map(c => c.claimedSen))
    result.allowedSen = Math.min(capSen ?? 0, claimedSen + sum(result.children.map(c => c.allowedSen)))

    const missing = [...(general?.missing ?? []), ...open.flatMap(c => c.verdict.missing)]
    if (capSen === null && general?.value !== false) missing.push({ key: 'propertyPrice' })
    result.missing = uniqueMissing(missing)
    if (groupOnly) {
      const statuses = result.children.map(c => c.status)
      result.status = statuses.includes('eligible') ? 'eligible' : statuses.includes('needsInfo') ? 'needsInfo' : 'notEligible'
    }
    else if (result.missing.length) result.status = 'needsInfo'
    else result.status = general?.value === true && capSen !== 0 ? 'eligible' : 'notEligible'
    result.leftSen = result.status === 'notEligible' ? 0 : (capSen ?? 0) - result.allowedSen
    return result
  }

  function limitLeft(result: ReliefResult, aboveSen: number): void {
    result.leftSen = Math.min(result.leftSen, aboveSen)
    const own = result.capSen === null ? 0 : result.capSen - result.allowedSen
    for (const child of result.children) limitLeft(child, Math.min(own, aboveSen))
  }

  const { incomeSen, lossSen, donations } = input.beforeReliefs ?? beforeReliefs(rules, input)
  const totalOf = (code: string): number => sum(input.claims.filter(c => c.code === code).map(c => c.amountSen))

  const reliefs = rules.reliefs.map(compute)
  for (const relief of reliefs) limitLeft(relief, Infinity)
  const totalIncome = incomeSen - lossSen - donations.allowedSen
  const reliefSen = sum(reliefs.map(r => r.allowedSen))
  const spouseGiven = reliefs.flatMap(r => [r, ...r.children]).some(r => r.code === 'SPOUSE' && r.allowedSen > 0)

  claims.push(...levies.map(({ id, status, missing }) => ({ id, status, missing })))

  const chargeableSen = Math.max(0, totalIncome - reliefSen)
  const bandTaxSen = taxOnBands(rules.bands, chargeableSen)
  let taxSen = bandTaxSen
  const take = (amount: number): number => {
    const used = Math.min(taxSen, amount)
    taxSen -= used
    return used
  }
  const low = chargeableSen <= rules.rebates.chargeableLimitSen
  const rebates = {
    selfSen: take(low ? rules.rebates.selfSen : 0),
    spouseSen: take(low && spouseGiven ? rules.rebates.spouseSen : 0),
    zakatSen: take(totalOf(ZAKAT)),
    levySen: take(sum(levies.filter(c => c.status === 'counted').map(c => c.amountSen))),
  }
  return { incomeSen, lossSen, donations, reliefSen, chargeableSen, bandTaxSen, rebates, taxSen, reliefs, claims }
}

export function assess(rules: RuleSet, input: YearInput, levies: LevyClaim[] = levyClaims(input)): Assessment {
  const outcome = calculate(rules, input, levies)
  const ruleByCode = new Map(flattenReliefs(rules.reliefs).map(r => [r.code, r]))
  const taxAfter = (change: Change): number => calculate(rules, input, levies, change).taxSen
  /** A group takes nothing itself, so using it in full means using what is inside it. */
  const roomIn = (result: ReliefResult): [string, number][] =>
    ruleByCode.get(result.code)?.claimable === false ? result.children.flatMap(roomIn) : [[result.code, result.leftSen]]
  const price = (result: ReliefResult): ReliefResult => ({
    ...result,
    savesSen: result.allowedSen > 0 ? taxAfter({ without: result.code }) - outcome.taxSen : 0,
    couldSaveSen: result.leftSen > 0 ? outcome.taxSen - taxAfter({ extraSen: new Map(roomIn(result)) }) : 0,
    children: result.children.map(price),
  })
  return { ...outcome, reliefs: outcome.reliefs.map(price) }
}
