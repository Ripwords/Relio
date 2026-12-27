import {
  TRAVEL_LEVY, describeCondition, findRelief, flattenReliefs, offCodes, ruleYears, rulesFor,
  type DocumentKind, type FactKey, type RuleSet,
} from '@relio/tax-rules'
import {
  assess, compareHousehold, dependsOnHistory, historyStops, taxByBand, unmetConditions, type Assessment, type BandTax, type Claim, type Facts, type Missing, type ReliefResult, type YearInput,
} from '@relio/tax-engine'
import { and, desc, eq, isNull, lt, max } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { claims, documents, filings, instalments, people, priorClaims } from '../../db/schema'
import { claimantsIn, claimsIn, usualAmounts } from './claims'
import { isError } from 'h3'
import { addChildReason, answerKeys, canConfirm, familyReason, openToOthers, spouseReason, claimHousehold, resolveClaimant, standing, type ClaimHousehold } from '../../shared/claimants'
import { waitingCounts } from '../../shared/records'
import { BY_PREMIUM } from '../../shared/repeat-bills'
import type { Statement } from '../../shared/statements'
import { countsAsBusiness, isBusiness, isUnsorted } from '../../shared/side-work'
import { usualWho, type Suggested, type UsualAmount } from '../../shared/suggestions'
import { canonical, yearOf, type Tx } from './common'
import { documentsIn, keptTwice, unsortedDocuments } from './documents'
import type { FilingType } from './filing'
import { deductedFrom, sourcesIn, sourcesOf, type SourceInYear } from './income'
import type { JobOffer } from '../../shared/payslip-jobs'
import { payslipJobOffers } from './payslip-jobs'
import { payslipMonths, unreadPayslips, type JobPayslips } from './payslips'
import { unreadReasons } from './read-outcome'
import type { ReadProblem } from '../../shared/read-problems'
import { childrenIn, getTaxpayer, personYear, type ChildInYear, type PersonYear } from './people'
import { otherClaimNames, rulesIn, rulesOrRefuse } from './rules'
import { owedBy, type Owed } from './settling'
import { statementsOf, uncheckedStatements } from './statements'
import { sortWaiting } from './suggestions'
import { waitingTransfers, type WaitingTransfers } from './transfers'

/** Reliefs taken from pay, with the employee’s usual share, used only until the real figure is entered. */
const payReliefs = [
  { code: 'EPF_CONTRIBUTION', rate: 0.11, figure: 'epfSen' },
  { code: 'SOCSO_EIS', rate: 0.007, figure: 'socsoSen' },
] as const

export interface ClaimInYear {
  id: string
  code: string
  name: string
  amountSen: number
  claimant: Claim['claimant']
  claimantProblem?: string | null
  childId: string | null
  note: string | null
  status: 'suggested' | 'confirmed'
  documentIds: string[]
  /** Date on the first linked receipt. */
  documentDate: string | null
  /** Who its documents are from. */
  vendors: string[]
  expects: DocumentKind[]
}

export interface CouldBeFor { who: ('spouse' | 'child')[], claimIds: string[] }

/** `unmet`: what would have to be true for a refused claim to count, in words. */
export type JudgedClaim = ClaimInYear & {
  unmet: string | null
  /** The document of this claim that looks like another one kept twice, to be settled before the claim is confirmed. Null when none does. */
  keptTwice: string | null
}

export type NextStep =
  | { kind: 'addIncome' | 'done' | 'nothing' }
  | { kind: 'payMissing' | 'sideIncomeMissing' | 'regularMissing', sourceId: string, name: string }
  | { kind: 'eaMissing', sourceId: string, name: string }
  | { kind: 'confirmClaims' | 'sortDocuments', count: number }
  | { kind: 'checkDetails', from: number }
  | { kind: 'question', question: Missing }
  | { kind: 'file', due: string }
  | { kind: 'filedChanged' }

/** What the filed return came to. `bands` is null when the tax rates were changed since, so they no longer add up to it. */
export type FiledFigures = Pick<Assessment, 'incomeSen' | 'lossSen' | 'donations' | 'reliefSen' | 'chargeableSen' | 'bandTaxSen' | 'rebates'> & { bands: BandTax[] | null }

export interface FiledView {
  type: FilingType
  version: number
  filedOn: string
  taxSen: number
  changed: boolean
  ruleRevision: number
  /** What was then paid to LHDN, or refunded when negative. */
  settledSen: number | null
  /** Null when the figures are on the spouse's return. */
  figures: FiledFigures | null
}

export interface YearView {
  year: number
  person: { id: string, name: string, birthDate: string | null, gender: 'female' | 'male' | null, spouseId: string | null, /** The year they married that spouse. */ marriedSince: number | null, fromSpouse: FactKey[] } & PersonYear
  carriedFrom: number | null
  rules: Pick<RuleSet, 'status' | 'revision' | 'checkedOn' | 'changes'>
  sources: SourceInYear[]
  /** The payslips kept for each job, month by month. No figure here comes from them until the person accepts their totals. */
  payslips: JobPayslips[]
  /** Jobs the person's payslips show that are not in the records, from any year. Nothing of them counts until one is accepted. */
  jobOffers: JobOffer[]
  /** Income documents filed under this year whose pay figures were never read. */
  unreadPayslips: number
  /** The income documents with no pay figures, by why the last reading kept none, or `untried`. */
  unreadWhy: Partial<Record<ReadProblem | 'untried', number>>
  claims: JudgedClaim[]
  /** The suggested claims, sorted: what looks right going by earlier confirmed claims, then what to check, each with why. */
  suggestions: Suggested[]
  /** The insurance premium statements filed under this year, each line as the rules judge it: what waits, what does not count and why. */
  statements: Statement[]
  /** Documents with an insurance claim that were read before each line was kept, so nothing checks them against the rules until they are read again. */
  uncheckedStatements: string[]
  /** Worked out from pay, and not counted until the EA form is entered. */
  suggested: { code: string, name: string, amountSen: number }[]
  confirmed: Assessment
  /** Confirmed claims plus everything still waiting to be confirmed. */
  possible: Assessment
  /** How the tax before rebates falls into the bands of the rates, at each end of the estimate. */
  taxBands: { confirmed: BandTax[], possible: BandTax[] }
  /** Codes of the reliefs a claim can be added under. */
  claimable: string[]
  pcbSen: number | null
  /** Tax paid to LHDN directly during the year (CP500). Null when none was entered. */
  instalmentsSen: number | null
  /**
   * Tax left after monthly deductions and instalments, at both ends of the estimate. Positive: still to pay. Negative: refund.
   * Null until every job has its figure for monthly tax deductions, or when nothing was paid yet.
   */
  balance: { lowSen: number, highSen: number } | null
  missingPcb: { id: string, name: string }[]
  /** The part of the higher estimate that is there because of income no monthly tax is taken from. */
  asideSen: number
  form: 'BE' | 'B'
  /** The entry marked as a business, which is why the form is B. Null on Form BE. */
  formBecause: { id: string, name: string } | null
  /** Side work whose kind was never chosen. While there is one, the form is not settled: it is BE unless that entry is a business. */
  formOpen: { id: string, name: string } | null
  /** When Form B is due for this year, whichever form the year is on. */
  dueForB: string
  due: string
  dueOnline: string | null
  /** Whether the return can be filed now. Null before the year ends, while its rules are not law, and once it is filed. */
  filing: 'open' | 'late' | null
  /** The year before, when claims were confirmed for it and its last filing date passed without it being marked as filed. */
  unfiledYear: number | null
  missingEa: { id: string, name: string }[]
  /** Added, but nobody has said what they are. Who each is from and its amount are there to name it by. */
  unsorted: { id: string, fileName: string, vendor: string | null, totalSen: number | null, damaged: boolean }[]
  /** What else waits in Records, counted as Records lists it: receipts no relief uses, and documents that may be kept twice. */
  recordsWaiting: { noRelief: number, duplicates: number }
  /** How many documents are kept under this year. */
  documentCount: number
  /** Money received that nobody has said the meaning of yet. None of it is income until the person accepts it. */
  transfers: WaitingTransfers
  children: ChildInYear[]
  /**
   * Confirmed claims answered “Me” before this year had a spouse or a first child, who they could be for instead. They stay as they are.
   * Said once on Year, until the person looks at each or leaves them. Null when there are none.
   */
  couldBeFor: CouldBeFor | null
  /** Codes of the reliefs that are switched off, with everything inside them. */
  off: string[]
  questions: Missing[]
  household: HouseholdView | null
  /** Money still to move for any filed year. */
  owed: Owed[]
  filed: FiledView | null
  next: NextStep
}

export interface HouseholdView {
  spouseName: string
  /** `under`: the person whose return a joint one goes on. */
  best: { kind: 'separate', totalSen: number } | { kind: 'joint', totalSen: number, under: string }
  jointAvailable: boolean | null
  separateSen: number
  jointSen: number
  savingSen: number
  moveChildren: { childId: string, to: string }[]
  claimedByBoth: string[]
  /** Reliefs either spouse can claim, where claiming them would save the other one more. */
  betterClaimedBy: { code: string, name: string, personId: string, savingSen: number }[]
}

export interface Prepared {
  input: YearInput
  withSuggested: YearInput
  sources: SourceInYear[]
  claims: ClaimInYear[]
  suggested: YearView['suggested']
  answers: PersonYear
  /** Answers that come from the spouse’s own records, so they can only be changed there. */
  fromSpouse: FactKey[]
  children: ChildInYear[]
  /**
   * Confirmed claims answered “Me” before this year had a spouse or a first child, who they could be for instead. They stay as they are.
   * Said once on Year, until the person looks at each or leaves them. Null when there are none.
   */
  couldBeFor: CouldBeFor | null
  /** Who a claim of this year can be for. */
  household: ClaimHousehold
  /** What was confirmed before from each issuer. Empty when no claim of this year is only suggested. */
  usual: UsualAmount[]
}

/** Only side work the person marked as a business moves the year to Form B. Work whose kind is not chosen yet never does. */
export const formFor = (sources: SourceInYear[]): 'B' | 'BE' => sources.some(isBusiness) ? 'B' : 'BE'

type Named = { id: string, name: string }
const named = (s?: SourceInYear): Named | null => s ? { id: s.id, name: s.name } : null
/** The entry that puts the year on Form B, and the one whose kind was never chosen, which leaves the form open. */
export const formWhy = (sources: SourceInYear[]): { formBecause: Named | null, formOpen: Named | null } =>
  ({ formBecause: named(sources.find(isBusiness)), formOpen: named(sources.find(isUnsorted)) })

/** Businesses whose costs came to more than their payments. A total typed by hand is never a loss. */
const lossOf = (sources: SourceInYear[]): number =>
  sources.filter(s => countsAsBusiness(s) && s.basis === 'entries').reduce((n, s) => n + Math.max(0, -(s.entriesSen ?? 0)), 0)

const totalOf = (sources: SourceInYear[], pick: (s: SourceInYear) => boolean): number =>
  sources.filter(pick).reduce((n, s) => n + s.sen, 0)

/** Claims refused in each year, worked out once. */
type Refused = Map<number, Promise<Set<string>>>

async function refusedIn(db: Db, personId: string, year: number, refused: Refused): Promise<Set<string>> {
  const rules = await rulesIn(db, year)
  if (!rules) return new Set()
  const { input } = await prepare(db, personId, year, refused)
  return new Set(assess(rules, input).claims.filter(c => c.status === 'ineligible' || c.status === 'notInThisYear').map(c => c.id))
}

/** Earlier years each limited relief was claimed. Nothing claimed later can change an earlier return. */
async function historyOf(db: Db, personId: string, rules: RuleSet, refused: Refused): Promise<Record<string, number[]>> {
  const { year } = rules
  const prior = (await db.select().from(priorClaims).where(eq(priorClaims.personId, personId))).filter(p => dependsOnHistory(rules, p.code))
  const confirmed = (await db.select({ id: claims.id, code: claims.code, year: claims.year }).from(claims)
    .where(and(eq(claims.personId, personId), eq(claims.status, 'confirmed'), lt(claims.year, year)))).filter(c => dependsOnHistory(rules, c.code))
  const recorded: typeof confirmed = []
  for (const claim of confirmed) {
    const known = refused.get(claim.year) ?? refusedIn(db, personId, claim.year, refused)
    refused.set(claim.year, known)
    // A claim that was refused gave no relief, so it does not use up the limit.
    if (!(await known).has(claim.id)) recorded.push(claim)
  }
  const answered = new Map(prior.map(p => [p.code, p.years.filter(y => y < year)]))
  const history: Record<string, number[]> = {}
  for (const code of new Set([...answered.keys(), ...recorded.map(c => c.code)])) {
    const before = answered.get(code)
    const here = recorded.filter(c => c.code === code).map(c => c.year)
    const times = (list: number[], y: number): number => list.filter(x => x === y).length
    // A year both answered and recorded is the same claim, not two.
    const claimed = [...new Set([...before ?? [], ...here])].sort((a, b) => a - b)
      .flatMap(y => Array.from({ length: Math.max(times(before ?? [], y), times(here, y)) }, () => y))
    // What was recorded here cannot stand in for other years, unless it settles the matter by itself.
    if (before || historyStops(rules, code, claimed)) history[code] = claimed
  }
  return history
}

/**
 * The parts of an input that can affect that year's own return, for comparing it with what was filed.
 * A limit over several years that the owner added or removed is left out, because changing a rule is not changing the return.
 */
function affecting(rules: RuleSet, input: YearInput): YearInput {
  const shipped = rulesFor(rules.year) ?? rules
  const limited = new Set(input.claims.map(c => c.code).filter(code => dependsOnHistory(rules, code) && dependsOnHistory(shipped, code)))
  const named = new Set(input.claims.map(c => c.dependentId))
  return {
    ...input,
    dependents: input.dependents.filter(d => d.sharePercent > 0 || named.has(d.id)),
    history: Object.fromEntries(Object.entries(input.history).flatMap(([code, years]) => {
      const earlier = years.filter(y => y < input.year)
      return limited.has(code) && (earlier.length || !years.length) ? [[code, earlier]] : []
    })),
  }
}

export async function prepare(db: Tx, personId: string, year: number, refused: Refused = new Map()): Promise<Prepared> {
  const rules = await rulesOrRefuse(db, year)
  const person = await getTaxpayer(db, personId)
  const [answers, sources, rows, children, history] = [
    await personYear(db, personId, year), await sourcesIn(db, personId, year), await claimsIn(db, personId, year),
    await childrenIn(db, year), await historyOf(db, personId, rules, refused),
  ]
  const facts = { ...answers.facts }
  const fromSpouse: FactKey[] = []
  // The link to a spouse has no year. It counts only in a year the person was married in.
  const spouseId = answers.maritalStatus === 'married' ? person.spouseId : null
  if (spouseId) {
    const spouse = await personYear(db, spouseId, year)
    const income = await sourcesIn(db, spouseId, year)
    const earns = income.reduce((n, s) => n + s.sen, 0) > lossOf(income)
    const known: Partial<Facts> = {
      spouseHasIncome: earns || (income.length && income.every(s => s.basis !== 'unknown') ? false : null),
      spouseIsDisabled: spouse.facts.selfIsDisabled,
    }
    for (const key of ['spouseHasIncome', 'spouseIsDisabled'] as const) {
      const value = known[key] ?? null
      if (value === null) continue
      facts[key] = value
      fromSpouse.push(key)
    }
    facts.livedWithSpouseAllYear ??= spouse.facts.livedWithSpouseAllYear
  }

  const household = claimHousehold({ ...person, maritalStatus: answers.maritalStatus }, children)
  const usual = rows.some(r => r.status === 'suggested') ? await usualAmounts(db, personId, year) : []
  const whoIn = (code: string) => claimantsIn(findRelief(rules, code)?.eligibility)
  const own: ClaimInYear[] = rows.map(r => ({
    id: r.id, code: r.code, amountSen: r.amountSen, note: r.note,
    // A suggested repeat bill is taken to be for whoever the issuer's confirmed bills were for. It is saved when the claim is confirmed.
    // Both go by the household of this year as it stands: an answer from before a spouse or a child was possible is asked again.
    ...resolveClaimant(whoIn(r.code), household, standing(whoIn(r.code), household, r), r.status === 'suggested' ? usualWho(usual, r.vendors, r.code, answerKeys(whoIn(r.code), household)) : null),
    status: r.status, documentIds: r.documentIds, documentDate: r.documentDate, vendors: r.vendors,
    name: findRelief(rules, r.code)?.name ?? otherClaimNames[r.code] ?? r.code,
    expects: findRelief(rules, r.code)?.documents ?? ['officialReceipt'],
  }))
  const toEngine = (list: ClaimInYear[]): Claim[] => list.map(engineClaim)
  const open = rows.map(r => ({ id: r.id, who: openToOthers(r, answerKeys(whoIn(r.code), household)) })).filter(o => o.who.length)
  const couldBeFor = open.length ? { who: (['spouse', 'child'] as const).filter(w => open.some(o => o.who.includes(w))), claimIds: open.map(o => o.id) } : null

  const off = offCodes(rules)
  const taken: Claim[] = []
  const takenIfConfirmed: Claim[] = []
  const suggested: YearView['suggested'] = []
  const fromPay = ({ code, rate, figure }: (typeof payReliefs)[number]): void => {
    const entered = rows.filter(r => r.code === code)
    // A confirmed claim replaces what the EA form or their pay implies.
    if (entered.some(r => r.status === 'confirmed') || !findRelief(rules, code)) return
    const add = (sen: number, id: string): Claim => ({ id, code, amountSen: sen, claimant: 'self', dependentId: null })
    let estimateSen = 0
    // Suggested claims are probably the same money as the EA figure, so only what goes beyond them is added.
    let coveredSen = entered.reduce((n, r) => n + r.amountSen, 0)
    for (const s of sources.filter(s => s.kind === 'job')) {
      const real = s.figures[figure]
      if (real !== null) {
        const beyondSen = Math.max(0, real - coveredSen)
        coveredSen -= real - beyondSen
        taken.push(add(real, `${code}:${s.id}`))
        takenIfConfirmed.push(add(beyondSen, `${code}:${s.id}`))
      }
      else if (s.basis !== 'unknown') estimateSen += Math.round(s.sen * rate)
    }
    if (estimateSen > 0 && !entered.length && !off.has(code)) suggested.push({ code, name: findRelief(rules, code)?.name ?? code, amountSen: estimateSen })
  }
  payReliefs.forEach(fromPay)

  const confirmedClaims = toEngine(own.filter(c => c.status === 'confirmed'))
  const lossSen = lossOf(sources)
  const input: YearInput = {
    year,
    income: {
      employmentSen: totalOf(sources, s => s.kind === 'job'),
      businessSen: totalOf(sources, countsAsBusiness),
      otherSen: totalOf(sources, s => s.kind !== 'job' && !countsAsBusiness(s)),
    },
    ...(lossSen > 0 ? { businessLossSen: lossSen } : {}),
    maritalStatus: answers.maritalStatus,
    gender: person.gender,
    joint: false,
    facts,
    property: answers.property,
    dependents: children.map(({ name: _name, shares, ...c }) => ({ ...c, sharePercent: shares[personId] ?? 0 })),
    history,
    claims: [...confirmedClaims, ...taken],
  }
  const withSuggested: YearInput = {
    ...input,
    claims: [
      ...confirmedClaims, ...takenIfConfirmed, ...toEngine(own.filter(c => c.status === 'suggested')),
      ...suggested.map((s): Claim => ({ id: `suggested:${s.code}`, code: s.code, amountSen: s.amountSen, claimant: 'self', dependentId: null })),
    ],
  }
  return { input, withSuggested, sources, claims: own, suggested, answers, fromSpouse, children, household, usual, couldBeFor }
}

export const engineClaim = (c: ClaimInYear): Claim => ({
  id: c.id, code: c.code, amountSen: c.amountSen, claimant: c.claimant, dependentId: c.childId,
  ...(c.claimantProblem ? { claimantUnavailable: true } : {}),
})

/** Whether this is the figure for `code` taken from pay, which nobody entered as a claim. */
export const isFromPay = (claim: Claim, code: string): boolean => claim.id.startsWith(`${code}:`)

export function whyRefused(rules: RuleSet, input: YearInput, claim: ClaimInYear): string {
  if (claim.code === TRAVEL_LEVY) return 'it is for one of your first two trips'
  if (claim.claimantProblem === spouseReason) return 'you are married'
  if (claim.claimantProblem === familyReason) return 'you have a spouse or child that year'
  if (claim.claimantProblem === addChildReason || (claim.claimantProblem && claim.claimant === 'child')) return 'the child is in your household that year'
  const conditions = unmetConditions(rules, input, engineClaim(claim))
  return conditions.length ? describeCondition({ op: 'all', of: conditions }) : 'it is for you'
}

const flat = (list: ReliefResult[]): ReliefResult[] => list.flatMap(r => [r, ...flat(r.children)])

/** What is worth asking: anything holding back a claim or an automatic relief, most tax first. */
function questionsFor(result: Assessment): Missing[] {
  const automatic = flat(result.reliefs).filter(r => r.automatic && r.missing.length && r.couldSaveSen > 0)
    .sort((a, b) => b.couldSaveSen - a.couldSaveSen)
  const list = [...result.claims.flatMap(c => c.missing), ...automatic.flatMap(r => r.missing)]
  return [...new Map(list.map(m => [`${m.key}|${m.dependentId ?? ''}|${m.code ?? ''}`, m])).values()]
}

interface Member { id: string, input: YearInput }

function householdView(rules: RuleSet, viewer: Member, spouse: Member & { name: string }): HouseholdView {
  // Always compared in the same order, so equal savings are settled the same way on both spouses' pages.
  const [a, b] = viewer.id < spouse.id ? [viewer, spouse] : [spouse, viewer]
  const result = compareHousehold(rules, a.input, b.input)
  const idOf = { a: a.id, b: b.id }
  const names = new Map(flattenReliefs(rules.reliefs).map(r => [r.code, r.name]))
  return {
    spouseName: spouse.name,
    best: result.best.kind === 'joint' ? { ...result.best, under: idOf[result.best.under] } : result.best,
    jointAvailable: result.joint.available,
    separateSen: result.separate.totalSen,
    jointSen: Math.min(result.joint.underASen, result.joint.underBSen),
    savingSen: result.savingSen,
    moveChildren: Object.entries(result.moves).map(([childId, to]) => ({ childId, to: idOf[to] })),
    claimedByBoth: result.claimedByBoth,
    betterClaimedBy: result.betterClaims.map(({ code, to, savingSen }) => ({
      code, name: names.get(code) ?? code, personId: idOf[to], savingSen,
    })),
  }
}

function filedFigures(rules: RuleSet, assessment: Assessment | null): FiledFigures | null {
  if (!assessment) return null
  const { incomeSen, reliefSen, chargeableSen, bandTaxSen, rebates } = assessment
  const bands = taxByBand(rules.bands, chargeableSen)
  return {
    // Years filed before losses and donations were kept apart have neither.
    incomeSen, lossSen: assessment.lossSen ?? 0, donations: assessment.donations ?? { claimedSen: 0, allowedSen: 0 }, reliefSen, chargeableSen, bandTaxSen, rebates,
    bands: bands.reduce((n, b) => n + b.taxSen, 0) === bandTaxSen ? bands : null,
  }
}

function nextStep(view: Omit<YearView, 'next'>): NextStep {
  if (view.filed) return { kind: view.filed.changed ? 'filedChanged' : 'done' }
  if (!view.sources.length) return { kind: 'addIncome' }
  const unknown = view.sources.find(s => s.basis === 'unknown')
  if (unknown) return { kind: unknown.kind === 'job' ? 'payMissing' : 'sideIncomeMissing', sourceId: unknown.id, name: unknown.name }
  const unsorted = view.sources.find(isUnsorted)
  if (unsorted) return { kind: 'regularMissing', sourceId: unsorted.id, name: unsorted.name }
  // One with nobody it could be for cannot be confirmed, so it does not hold the next step back.
  const waiting = view.claims.filter(c => c.status === 'suggested' && canConfirm(c, view.off)).length
  if (waiting) return { kind: 'confirmClaims', count: waiting }
  if (view.unsorted.length) return { kind: 'sortDocuments', count: view.unsorted.length }
  if (view.carriedFrom !== null) return { kind: 'checkDetails', from: view.carriedFrom }
  const question = view.person.maritalStatus === null ? { key: 'maritalStatus' as const } : view.questions[0]
  if (question) return { kind: 'question', question }
  const ea = view.missingEa[0]
  if (ea) return { kind: 'eaMissing', sourceId: ea.id, name: ea.name }
  return view.filing ? { kind: 'file', due: view.due } : { kind: 'nothing' }
}

export async function yearView(db: Db, personId: string, year: number, today: string): Promise<YearView> {
  const rules = await rulesOrRefuse(db, year)
  const person = await getTaxpayer(db, personId)
  const { input, withSuggested, sources, claims: own, suggested, answers, fromSpouse, children, household: claimsFor, usual, couldBeFor } = await prepare(db, personId, year)
  const confirmed = assess(rules, input)
  const possible = assess(rules, withSuggested)
  const isRefused = (c: ClaimInYear): boolean =>
    (c.status === 'confirmed' ? confirmed : possible).claims.find(x => x.id === c.id)?.status === 'ineligible'

  let household: HouseholdView | null = null
  if (person.spouseId && answers.maritalStatus === 'married') {
    const [spouse] = await db.select().from(people).where(eq(people.id, person.spouseId))
    const other = await prepare(db, person.spouseId, year)
    if (spouse) household = householdView(rules, { id: personId, input }, { id: spouse.id, name: spouse.name, input: other.input })
  }

  const [filing] = await db.select().from(filings).where(and(eq(filings.personId, personId), eq(filings.year, year)))
    .orderBy(desc(filings.version)).limit(1)
  const jobs = sources.filter(s => s.kind === 'job')
  const pcbSen = jobs.length ? deductedFrom(sources) : null
  const [paid] = await db.select().from(instalments).where(and(eq(instalments.personId, personId), eq(instalments.year, year)))
  const instalmentsSen = paid?.paidSen ?? null
  const deductedSen = jobs.length || instalmentsSen ? deductedFrom(sources) : null
  const paidSen = deductedSen === null ? null : deductedSen + (instalmentsSen ?? 0)
  const form = formFor(sources)
  // Figures from the EA form still replaced by an estimate. A confirmed claim stands in for them.
  const off = offCodes(rules)
  const awaited = payReliefs.filter(({ code }) => findRelief(rules, code) && !off.has(code) && !own.some(c => c.code === code && c.status === 'confirmed'))
    .map(r => r.figure)
  const listed = await documentsIn(db, personId, year)
  // A claim's receipt can be filed under another year than the claim, so those are looked up where they are.
  const here = new Set(listed.map(d => d.id))
  const twice = new Set([...listed.filter(d => d.duplicateOf.length).map(d => d.id), ...await keptTwice(db, personId, own.flatMap(c => c.documentIds).filter(id => !here.has(id)))])
  const judged = own.map(c => ({ ...c, unmet: isRefused(c) ? whyRefused(rules, input, c) : null, keptTwice: c.documentIds.find(id => twice.has(id)) ?? null }))
  const waits = judged.some(c => c.status === 'suggested')
  const view: Omit<YearView, 'next'> = {
    year,
    person: { id: person.id, name: person.name, birthDate: person.birthDate, gender: person.gender, spouseId: person.spouseId, marriedSince: person.marriedSince, ...answers, facts: input.facts, fromSpouse },
    carriedFrom: answers.carriedFrom,
    rules: { status: rules.status, revision: rules.revision, checkedOn: rules.checkedOn, changes: rules.changes },
    sources, payslips: await payslipMonths(db, personId, year, today), jobOffers: await payslipJobOffers(db, personId), unreadPayslips: await unreadPayslips(db, personId, year), unreadWhy: await unreadReasons(db, personId, year), claims: judged,
    suggestions: waits ? sortWaiting({ rules, claims: judged, household: claimsFor, confirmed, possible, usual }) : [],
    statements: await statementsOf(db, personId, { year }),
    uncheckedStatements: await uncheckedStatements(db, [...new Set(own.filter(c => BY_PREMIUM.includes(c.code)).flatMap(c => c.documentIds))]),
    suggested, confirmed, possible,
    taxBands: { confirmed: taxByBand(rules.bands, confirmed.chargeableSen), possible: taxByBand(rules.bands, possible.chargeableSen) },
    claimable: flattenReliefs(rules.reliefs).filter(r => !r.automatic && r.claimable !== false && !off.has(r.code)).map(r => r.code),
    pcbSen, instalmentsSen,
    balance: paidSen === null ? null : { lowSen: Math.min(possible.taxSen, confirmed.taxSen) - paidSen, highSen: confirmed.taxSen - paidSen },
    missingPcb: jobs.filter(s => s.figures.pcbSen === null).map(({ id, name }) => ({ id, name })),
    asideSen: Math.max(0, confirmed.taxSen - assess(rules, { ...input, businessLossSen: 0, income: { ...input.income, businessSen: 0, otherSen: 0 } }).taxSen),
    form, ...formWhy(sources), dueForB: rules.filing.B.due, due: rules.filing[form].due, dueOnline: rules.filing[form].online,
    filing: filing || !sources.length || rules.status !== 'law' || today <= `${year}-12-31` ? null : today > (rules.filing[form].online ?? rules.filing[form].due) ? 'late' : 'open',
    unfiledYear: await neverFiled(db, personId, year - 1, today) ? year - 1 : null,
    missingEa: today > `${year}-12-31` ? jobs.filter(s => s.basis !== 'ea' || awaited.some(key => s.figures[key] === null)).map(({ id, name }) => ({ id, name })) : [],
    unsorted: await unsortedDocuments(db, personId, year),
    recordsWaiting: waitingCounts(listed),
    documentCount: listed.length,
    transfers: await waitingTransfers(db, personId, year, listed),
    children,
    // Nothing to check once the return is in.
    couldBeFor: filing ? null : couldBeFor,
    off: [...off],
    questions: questionsFor(possible),
    household,
    owed: await owedBy(db, personId),
    filed: filing
      ? {
          type: filing.snapshot.type, version: filing.version, filedOn: filing.filedOn,
          taxSen: filing.snapshot.assessment?.taxSen ?? 0, ruleRevision: filing.snapshot.ruleRevision, settledSen: filing.settledSen,
          figures: filedFigures(rules, filing.snapshot.assessment),
          changed: canonical(affecting(rules, filing.snapshot.input)) !== canonical(affecting(rules, input)),
        }
      : null,
  }
  return { ...view, next: nextStep(view) }
}

/** Every year with rules up to this one, so that an earlier year can be opened before anything is in it. A later year only once something is recorded in it. */
export async function yearsFor(db: Db, personId: string, today: string): Promise<number[]> {
  const now = yearOf(today)
  const { events } = await sourcesOf(db, personId)
  const [c] = await db.select({ to: max(claims.year) }).from(claims).where(eq(claims.personId, personId))
  const last = Math.max(now, ...events.map(e => yearOf(e.date)), c?.to ?? now)
  return ruleYears().filter(y => y <= last).reverse()
}

export interface YearTax {
  year: number
  /** The tax filed, or else the lower figure of the estimate. Null when it cannot be worked out yet, or is on the spouse's return. */
  taxSen: number | null
  reliefSen: number | null
  filed: boolean
}

/** How many years the Year page compares. */
const YEARS_COMPARED = 5

/**
 * The tax and the reliefs of each of a person's last years with income recorded, oldest first.
 * A filed year gives what was filed. Any other is worked out from its inputs alone, without the rest of what a year's page needs.
 */
export async function taxByYear(db: Db, personId: string, today: string): Promise<YearTax[]> {
  const found: YearTax[] = []
  const refused: Refused = new Map()
  for (const year of await yearsFor(db, personId, today)) {
    if (found.length === YEARS_COMPARED) break
    const [filing] = await db.select({ snapshot: filings.snapshot }).from(filings).where(and(eq(filings.personId, personId), eq(filings.year, year)))
      .orderBy(desc(filings.version)).limit(1)
    if (filing) {
      const { assessment } = filing.snapshot
      found.push({ year, taxSen: assessment?.taxSen ?? null, reliefSen: assessment?.reliefSen ?? null, filed: true })
      continue
    }
    if (!(await sourcesIn(db, personId, year)).length) continue
    found.push({ year, filed: false, ...await estimateOf(db, personId, year, refused) })
  }
  return found.reverse()
}

async function estimateOf(db: Db, personId: string, year: number, refused: Refused): Promise<Pick<YearTax, 'taxSen' | 'reliefSen'>> {
  const none = { taxSen: null, reliefSen: null }
  try {
    const rules = await rulesOrRefuse(db, year)
    const { input, withSuggested, sources } = await prepare(db, personId, year, refused)
    const [confirmed, possible] = [assess(rules, input), assess(rules, withSuggested)]
    // Income with no amount yet gives no tax to show, which is not the same as no tax.
    if (confirmed.incomeSen <= 0 && sources.some(s => s.basis === 'unknown')) return none
    const { taxSen, reliefSen } = possible.taxSen <= confirmed.taxSen ? possible : confirmed
    return { taxSen, reliefSen }
  }
  catch (error) {
    // A year that cannot be worked out, such as one whose rules are missing, says so. It does not hide the other years.
    if (isError(error) && error.statusCode < 500) return none
    throw error
  }
}

/** The last day any return for a year is accepted. */
const lastFilingDay = (year: number): string => rulesFor(year)?.filing.B.online ?? `${year + 1}-07-15`

/** Years without a confirmed claim are left out: they were probably filed without Relio. */
async function neverFiled(db: Db, personId: string, year: number, today: string): Promise<boolean> {
  if (!rulesFor(year) || today <= lastFilingDay(year)) return false
  const [claimed] = await db.select({ id: claims.id }).from(claims).where(and(eq(claims.personId, personId), eq(claims.year, year), eq(claims.status, 'confirmed'))).limit(1)
  if (!claimed) return false
  const [done] = await db.select({ year: filings.year }).from(filings).where(and(eq(filings.personId, personId), eq(filings.year, year))).limit(1)
  return !done
}

/** Whether anything at all is recorded for a year: income, a claim or a document. */
async function hasRecords(db: Db, personId: string, year: number): Promise<boolean> {
  if ((await sourcesIn(db, personId, year)).length) return true
  const [claimed] = await db.select({ id: claims.id }).from(claims).where(and(eq(claims.personId, personId), eq(claims.year, year))).limit(1)
  if (claimed) return true
  const [kept] = await db.select({ id: documents.id }).from(documents).where(and(eq(documents.personId, personId), eq(documents.year, year), isNull(documents.binnedAt))).limit(1)
  return !!kept
}

/**
 * Last year stays open first until it is filed or its last filing date passes, because that is the return being prepared.
 * Receipts alone are enough for that: its income is often the last thing added. This year's records pile up meanwhile.
 */
export async function defaultYear(db: Db, personId: string, today: string): Promise<number> {
  const now = yearOf(today)
  const latest = ruleYears().filter(y => y <= now).at(-1) ?? now
  if (!rulesFor(now - 1) || today > lastFilingDay(now - 1)) return latest
  if (!await hasRecords(db, personId, now - 1)) return latest
  const filed = await db.select({ year: filings.year }).from(filings).where(and(eq(filings.personId, personId), eq(filings.year, now - 1))).limit(1)
  return filed.length ? latest : now - 1
}

/** What each code is called in a year, with the switched-off reliefs, which can still have claims. */
export async function claimNames(db: Tx, year: number): Promise<Map<string, string>> {
  const rules = await rulesOrRefuse(db, year)
  return new Map([...flattenReliefs(rules.reliefs).map((r): [string, string] => [r.code, r.name]), ...Object.entries(otherClaimNames)])
}

/** Reliefs, with where the rules put them, for choosing what a receipt is for. */
export async function claimChoices(db: Tx, year: number) {
  const rules = await rulesOrRefuse(db, year)
  const off = offCodes(rules)
  const choices = flattenReliefs(rules.reliefs).filter(r => !r.automatic && r.claimable !== false && !off.has(r.code))
    .map(r => ({ code: r.code, name: r.name, covers: r.covers ?? null, notes: r.notes ?? null, claimants: claimantsIn(r.eligibility) }))
  return [...choices, ...Object.entries(otherClaimNames).map(([code, name]) => ({ code, name, covers: null, notes: null, claimants: null }))]
}

