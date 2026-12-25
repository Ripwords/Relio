import {
  DONATION_APPROVED, GIFT_GOVERNMENT, TRAVEL_LEVY, ZAKAT, flattenReliefs, otherClaimCodes,
  type ReliefRule, type RuleSet,
} from '@relio/tax-rules'
import { couldQualify, evaluate, uniqueMissing, type Verdict } from './eligibility'
import type { Assessment, Claim, Missing, ReliefResult, YearInput } from './types'

/** Only two trips in a lifetime qualify for the departure levy rebate. */
const LEVY_TRIPS = 2

const sum = (list: number[]): number => list.reduce((a, b) => a + b, 0)
const share = (sen: number, percent: number): number => Math.round((sen * percent) / 100)

export function taxOnBands(bands: RuleSet['bands'], chargeableSen: number): number {
  const scaled = bands.reduce((total, band, i) => {
    const top = Math.min(chargeableSen, bands[i + 1]?.fromSen ?? Infinity)
    return total + Math.max(0, top - band.fromSen) * band.rateBp
  }, 0)
  return Math.round(scaled / 10_000)
}

/** Children already given a relief from each exclusive group. */
function exclusiveWinners(reliefs: ReliefRule[], input: YearInput): Map<string, string> {
  const winners = new Map<string, string>()
  const ranked = flattenReliefs(reliefs)
    .flatMap(r => (r.exclusive ? [{ relief: r, ...r.exclusive }] : []))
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
  if (!relief.eligibility) return { ...claim, verdict: { value: true, missing: [] } }
  const dependent = input.dependents.find(d => d.id === claim.dependentId) ?? 'unspecified'
  return { ...claim, verdict: evaluate(relief.eligibility, input, { code: relief.code, claimant: claim.claimant, dependent }) }
}

function capOf(relief: ReliefRule, input: YearInput): number | null {
  const cap = relief.cap
  if (cap.kind === 'fixed') return cap.sen
  if (cap.kind === 'perDependent') return null
  const { priceSen, sharePercent } = input.property
  if (priceSen === null) return null
  return share(cap.tiers.find(t => priceSen <= t.maxPriceSen)?.sen ?? 0, sharePercent)
}

export function assess(rules: RuleSet, input: YearInput): Assessment {
  if (rules.year !== input.year) throw new Error(`Rules for ${rules.year} cannot assess ${input.year}`)

  const winners = exclusiveWinners(rules.reliefs, input)
  const ruleByCode = new Map(flattenReliefs(rules.reliefs).map(r => [r.code, r]))
  const judged = new Map<string, Judged[]>()
  const claims: Assessment['claims'] = []
  for (const claim of input.claims) {
    if (claim.amountSen < 0) throw new Error('A claim cannot be negative')
    const relief = ruleByCode.get(claim.code)
    if (relief && !relief.automatic && relief.claimable !== false) {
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

  function perDependent(relief: ReliefRule, eachSen: number): ReliefResult {
    const result = blank(relief)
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
    result.capSen = result.allowedSen + result.leftSen
    result.missing = uniqueMissing(missing)
    result.status = missing.length ? 'needsInfo' : result.allowedSen > 0 ? 'eligible' : 'notEligible'
    return result
  }

  function compute(relief: ReliefRule): ReliefResult {
    if (relief.cap.kind === 'perDependent') return perDependent(relief, relief.cap.sen)
    const result = blank(relief)
    const capSen = capOf(relief, input)
    const own = judged.get(relief.code) ?? []
    const groupOnly = relief.claimable === false
    const general = groupOnly ? null : couldQualify(relief.eligibility, input, relief.code)
    const counted = own.filter(c => c.verdict.value === true)
    const open = own.filter(c => c.verdict.value === null)

    result.children = (relief.children ?? []).map(compute)
    for (const filler of relief.children?.filter(c => c.fillsInto) ?? []) {
      const target = result.children.find(c => c.code === filler.code)
      if (!target) continue
      const room = sum(result.children
        .filter(c => filler.fillsInto?.includes(c.code))
        .map(c => (c.capSen ?? 0) - c.allowedSen))
      target.capSen = room
      target.allowedSen = Math.min(target.claimedSen, room)
      target.leftSen = room - target.allowedSen
    }

    const claimedSen = relief.automatic
      ? (general?.value === true ? capSen ?? 0 : 0)
      : sum(counted.map(c => c.amountSen))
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

  const incomeSen = sum(Object.values(input.income).map(n => Math.max(0, n)))
  const totalOf = (code: string): number => sum(input.claims.filter(c => c.code === code).map(c => c.amountSen))
  const approved = totalOf(DONATION_APPROVED)
  const gifts = totalOf(GIFT_GOVERNMENT)
  const donations = {
    claimedSen: approved + gifts,
    allowedSen: Math.min(incomeSen, Math.min(approved, share(incomeSen, rules.donations.capPercentOfIncome)) + gifts),
  }

  const reliefs = rules.reliefs.map(compute)
  for (const relief of reliefs) limitLeft(relief, Infinity)
  const totalIncome = incomeSen - donations.allowedSen
  const reliefSen = sum(reliefs.map(r => r.allowedSen))
  const spouseGiven = reliefs.flatMap(r => [r, ...r.children]).some(r => r.code === 'SPOUSE' && r.allowedSen > 0)

  const levyClaims = input.claims.filter(c => c.code === TRAVEL_LEVY).sort((a, b) => b.amountSen - a.amountSen)
  const levyHistory = input.history[TRAVEL_LEVY]
  const levyCounted = levyHistory ? levyClaims.slice(0, Math.max(0, LEVY_TRIPS - levyHistory.length)) : []
  for (const claim of levyClaims) {
    claims.push(levyHistory
      ? { id: claim.id, status: levyCounted.includes(claim) ? 'counted' : 'ineligible', missing: [] }
      : { id: claim.id, status: 'needsInfo', missing: [{ key: 'history', code: TRAVEL_LEVY }] })
  }

  function taxWith(reliefTotal: number) {
    const chargeableSen = Math.max(0, totalIncome - reliefTotal)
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
      levySen: take(sum(levyCounted.map(c => c.amountSen))),
    }
    return { chargeableSen, bandTaxSen, rebates, taxSen }
  }

  const outcome = taxWith(reliefSen)
  const price = (result: ReliefResult): void => {
    result.savesSen = taxWith(reliefSen - result.allowedSen).taxSen - outcome.taxSen
    result.couldSaveSen = outcome.taxSen - taxWith(reliefSen + result.leftSen).taxSen
    result.children.forEach(price)
  }
  reliefs.forEach(price)

  return { incomeSen, donations, reliefSen, ...outcome, reliefs, claims }
}
