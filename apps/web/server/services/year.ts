import {
  TRAVEL_LEVY, ZAKAT, DONATION_APPROVED, GIFT_GOVERNMENT, findRelief, flattenReliefs, ruleYears, rulesFor,
  type DocumentKind, type RuleSet,
} from '@relio/tax-rules'
import {
  assess, compareHousehold, type Assessment, type Claim, type HouseholdResult, type Missing, type ReliefResult, type YearInput,
} from '@relio/tax-engine'
import { and, desc, eq, max, min, ne } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { claims, documents, filings, people, priorClaims } from '../../db/schema'
import { claimantsIn, claimsIn } from './claims'
import { canonical, refuse, yearOf } from './common'
import { unsortedDocuments } from './documents'
import type { FilingType } from './filing'
import { sourcesIn, sourcesOf, type SourceInYear } from './income'
import { childrenIn, getTaxpayer, personYear, type ChildInYear, type PersonYear } from './people'

/** The employee's usual share, used only until the real figure is entered. */
const EPF_RATE = 0.11
const SOCSO_EIS_RATE = 0.007

export const otherClaimNames: Record<string, string> = {
  [DONATION_APPROVED]: 'Donation to an approved body',
  [GIFT_GOVERNMENT]: 'Gift to the government',
  [ZAKAT]: 'Zakat',
  [TRAVEL_LEVY]: 'Departure levy for umrah or a pilgrimage',
}

export interface ClaimInYear {
  id: string
  code: string
  name: string
  amountSen: number
  claimant: Claim['claimant']
  childId: string | null
  note: string | null
  status: 'suggested' | 'confirmed'
  documentIds: string[]
  expects: DocumentKind[]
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

export interface FiledView {
  type: FilingType
  version: number
  filedOn: string
  taxSen: number
  changed: boolean
  ruleRevision: number
}

export interface YearView {
  year: number
  person: { id: string, name: string, birthDate: string | null, gender: 'female' | 'male' | null, spouseId: string | null } & PersonYear
  carriedFrom: number | null
  rules: Pick<RuleSet, 'status' | 'revision' | 'checkedOn' | 'changes'>
  sources: SourceInYear[]
  claims: ClaimInYear[]
  /** Worked out from pay, and not counted until the EA form is entered. */
  suggested: { code: string, name: string, amountSen: number }[]
  confirmed: Assessment
  /** Confirmed claims plus everything still waiting to be confirmed. */
  possible: Assessment
  /** Null until every job has its figure for monthly tax deductions. */
  pcbSen: number | null
  /** Positive: still to pay. Negative: refund. */
  balanceSen: number | null
  form: 'BE' | 'B'
  due: string
  dueOnline: string | null
  missingEa: { id: string, name: string }[]
  unsorted: { id: string, fileName: string }[]
  children: ChildInYear[]
  questions: Missing[]
  household: HouseholdView | null
  filed: FiledView | null
  next: NextStep
}

export interface HouseholdView {
  spouseName: string
  best: HouseholdResult['best']
  jointAvailable: boolean | null
  separateSen: number
  jointSen: number
  savingSen: number
  moveChildren: { childId: string, to: string }[]
  claimedByBoth: string[]
  /** Reliefs either spouse can claim, where claiming them would save the other one more. */
  betterClaimedBy: { code: string, name: string, personId: string }[]
}

export interface Prepared {
  input: YearInput
  withSuggested: YearInput
  sources: SourceInYear[]
  claims: ClaimInYear[]
  suggested: YearView['suggested']
  answers: PersonYear
  children: ChildInYear[]
}

const totalOf = (sources: SourceInYear[], pick: (s: SourceInYear) => boolean): number =>
  sources.filter(pick).reduce((n, s) => n + s.sen, 0)

export function rulesOrRefuse(year: number): RuleSet {
  const rules = rulesFor(year)
  if (!rules) throw refuse(`There are no rules for ${year} yet.`, 404)
  return rules
}

async function historyOf(db: Db, personId: string, year: number): Promise<Record<string, number[]>> {
  const prior = await db.select().from(priorClaims).where(eq(priorClaims.personId, personId))
  const recorded = await db.select({ code: claims.code, year: claims.year }).from(claims)
    .where(and(eq(claims.personId, personId), eq(claims.status, 'confirmed'), ne(claims.year, year)))
  const history: Record<string, number[]> = Object.fromEntries(prior.map(p => [p.code, [...p.years]]))
  for (const c of recorded) {
    // Two trips count over a lifetime, so what this app saw cannot stand in for the years before it.
    if (c.code === TRAVEL_LEVY && !history[c.code]) continue
    ;(history[c.code] ??= []).push(c.year)
  }
  for (const code of Object.keys(history)) history[code]?.sort((a, b) => a - b)
  return history
}

export async function prepare(db: Db, personId: string, year: number, followSpouse = true): Promise<Prepared> {
  const rules = rulesOrRefuse(year)
  const person = await getTaxpayer(db, personId)
  const [answers, sources, rows, children, history] = [
    await personYear(db, personId, year), await sourcesIn(db, personId, year), await claimsIn(db, personId, year),
    await childrenIn(db, year), await historyOf(db, personId, year),
  ]
  const facts = { ...answers.facts }
  if (person.spouseId && followSpouse) {
    const spouse = await personYear(db, person.spouseId, year)
    const income = await sourcesIn(db, person.spouseId, year)
    if (income.length) facts.spouseHasIncome = income.some(s => s.sen > 0 || s.basis === 'unknown')
    facts.spouseIsDisabled ??= spouse.facts.selfIsDisabled
    facts.livedWithSpouseAllYear ??= spouse.facts.livedWithSpouseAllYear
  }

  const own: ClaimInYear[] = rows.map(r => ({
    id: r.id, code: r.code, amountSen: r.amountSen, claimant: r.claimant, childId: r.childId, note: r.note,
    status: r.status, documentIds: r.documentIds,
    name: findRelief(rules, r.code)?.name ?? otherClaimNames[r.code] ?? r.code,
    expects: findRelief(rules, r.code)?.documents ?? ['officialReceipt'],
  }))
  const toEngine = (list: ClaimInYear[]): Claim[] => list.map(c => ({
    id: c.id, code: c.code, amountSen: c.amountSen, claimant: c.claimant, dependentId: c.childId,
  }))

  const taken: Claim[] = []
  const suggested: YearView['suggested'] = []
  const fromPay = (code: string, rate: number, figure: 'epfSen' | 'socsoSen'): void => {
    // A claim someone entered themselves replaces what their pay implies.
    if (rows.some(r => r.code === code) || !findRelief(rules, code)) return
    const add = (sen: number, id: string): Claim => ({ id, code, amountSen: sen, claimant: 'self', dependentId: null })
    let estimateSen = 0
    for (const s of sources.filter(s => s.kind === 'job')) {
      const real = s.figures[figure]
      if (real !== null) taken.push(add(real, `${code}:${s.id}`))
      else if (s.basis === 'estimate') estimateSen += Math.round(s.sen * rate)
    }
    if (estimateSen > 0) suggested.push({ code, name: findRelief(rules, code)?.name ?? code, amountSen: estimateSen })
  }
  fromPay('EPF_CONTRIBUTION', EPF_RATE, 'epfSen')
  fromPay('SOCSO_EIS', SOCSO_EIS_RATE, 'socsoSen')

  const input: YearInput = {
    year,
    income: {
      employmentSen: totalOf(sources, s => s.kind === 'job'),
      businessSen: totalOf(sources, s => s.kind === 'side' && s.isRegular === true),
      otherSen: totalOf(sources, s => s.kind === 'other' || (s.kind === 'side' && s.isRegular !== true)),
    },
    maritalStatus: answers.maritalStatus,
    gender: person.gender,
    joint: false,
    facts,
    property: answers.property,
    dependents: children.map(({ name: _name, shares, ...c }) => ({ ...c, sharePercent: shares[personId] ?? 0 })),
    history,
    claims: [...toEngine(own.filter(c => c.status === 'confirmed')), ...taken],
  }
  const withSuggested: YearInput = {
    ...input,
    claims: [
      ...input.claims, ...toEngine(own.filter(c => c.status === 'suggested')),
      ...suggested.map((s): Claim => ({ id: `suggested:${s.code}`, code: s.code, amountSen: s.amountSen, claimant: 'self', dependentId: null })),
    ],
  }
  return { input, withSuggested, sources, claims: own, suggested, answers, children }
}

const flat = (list: ReliefResult[]): ReliefResult[] => list.flatMap(r => [r, ...flat(r.children)])

/** What is worth asking: anything holding back a claim or an automatic relief, most tax first. */
function questionsFor(result: Assessment): Missing[] {
  const automatic = flat(result.reliefs).filter(r => r.automatic && r.missing.length && r.couldSaveSen > 0)
    .sort((a, b) => b.couldSaveSen - a.couldSaveSen)
  const list = [...result.claims.flatMap(c => c.missing), ...automatic.flatMap(r => r.missing)]
  return [...new Map(list.map(m => [`${m.key}|${m.dependentId ?? ''}|${m.code ?? ''}`, m])).values()]
}

function householdView(rules: RuleSet, person: { id: string, spouseId: string }, spouseName: string, result: HouseholdResult, a: YearInput): HouseholdView {
  const idOf = { a: person.id, b: person.spouseId }
  const holder = (childId: string): string => ((a.dependents.find(d => d.id === childId)?.sharePercent ?? 0) > 0 ? person.id : person.spouseId)
  const theirs = new Map(flat(result.separate.b.reliefs).map(r => [r.code, r]))
  const oneOnly = flattenReliefs(rules.reliefs).filter(r => r.oneSpouseOnly && !r.automatic && r.claimable !== false)
  return {
    spouseName,
    best: result.best,
    jointAvailable: result.joint.available,
    separateSen: result.separate.totalSen,
    jointSen: Math.min(result.joint.underASen, result.joint.underBSen),
    savingSen: result.savingSen,
    moveChildren: Object.entries(result.separate.children)
      .filter(([childId, to]) => idOf[to] !== holder(childId)).map(([childId, to]) => ({ childId, to: idOf[to] })),
    claimedByBoth: result.claimedByBoth,
    betterClaimedBy: oneOnly.flatMap((relief) => {
      const mine = flat(result.separate.a.reliefs).find(r => r.code === relief.code)
      const other = theirs.get(relief.code)
      if (!mine || !other || mine.status === 'notEligible' || mine.couldSaveSen === other.couldSaveSen) return []
      return [{ code: relief.code, name: relief.name, personId: mine.couldSaveSen > other.couldSaveSen ? person.id : person.spouseId }]
    }),
  }
}

function nextStep(view: Omit<YearView, 'next'>, today: string): NextStep {
  if (view.filed) return { kind: view.filed.changed ? 'filedChanged' : 'done' }
  if (!view.sources.length) return { kind: 'addIncome' }
  const unknown = view.sources.find(s => s.basis === 'unknown')
  if (unknown) return { kind: unknown.kind === 'job' ? 'payMissing' : 'sideIncomeMissing', sourceId: unknown.id, name: unknown.name }
  const unsorted = view.sources.find(s => s.kind === 'side' && s.isRegular === null)
  if (unsorted) return { kind: 'regularMissing', sourceId: unsorted.id, name: unsorted.name }
  const waiting = view.claims.filter(c => c.status === 'suggested').length
  if (waiting) return { kind: 'confirmClaims', count: waiting }
  if (view.unsorted.length) return { kind: 'sortDocuments', count: view.unsorted.length }
  if (view.carriedFrom !== null) return { kind: 'checkDetails', from: view.carriedFrom }
  const question = view.person.maritalStatus === null ? { key: 'maritalStatus' as const } : view.questions[0]
  if (question) return { kind: 'question', question }
  const ea = view.missingEa[0]
  if (ea) return { kind: 'eaMissing', sourceId: ea.id, name: ea.name }
  return today > `${view.year}-12-31` && view.rules.status === 'law' ? { kind: 'file', due: view.due } : { kind: 'nothing' }
}

export async function yearView(db: Db, personId: string, year: number, today: string): Promise<YearView> {
  const rules = rulesOrRefuse(year)
  const person = await getTaxpayer(db, personId)
  const { input, withSuggested, sources, claims: own, suggested, answers, children } = await prepare(db, personId, year)
  const confirmed = assess(rules, input)
  const possible = assess(rules, withSuggested)

  let household: HouseholdView | null = null
  if (person.spouseId && answers.maritalStatus === 'married') {
    const [spouse] = await db.select().from(people).where(eq(people.id, person.spouseId))
    const other = await prepare(db, person.spouseId, year)
    if (spouse) household = householdView(rules, { id: personId, spouseId: spouse.id }, spouse.name, compareHousehold(rules, input, other.input), input)
  }

  const [filing] = await db.select().from(filings).where(and(eq(filings.personId, personId), eq(filings.year, year)))
    .orderBy(desc(filings.version)).limit(1)
  const jobs = sources.filter(s => s.kind === 'job')
  const pcbSen = jobs.every(s => s.figures.pcbSen !== null) && jobs.length ? jobs.reduce((n, s) => n + (s.figures.pcbSen ?? 0), 0) : null
  const form = sources.some(s => s.kind === 'side' && s.isRegular === true) ? 'B' : 'BE'
  const view: Omit<YearView, 'next'> = {
    year,
    person: { id: person.id, name: person.name, birthDate: person.birthDate, gender: person.gender, spouseId: person.spouseId, ...answers, facts: input.facts },
    carriedFrom: answers.carriedFrom !== null && answers.carriedFrom < year ? answers.carriedFrom : null,
    rules: { status: rules.status, revision: rules.revision, checkedOn: rules.checkedOn, changes: rules.changes },
    sources, claims: own, suggested, confirmed, possible, pcbSen,
    balanceSen: pcbSen === null ? null : confirmed.taxSen - pcbSen,
    form, due: rules.filing[form].due, dueOnline: rules.filing[form].online,
    missingEa: today > `${year}-12-31` ? jobs.filter(s => s.basis !== 'ea').map(({ id, name }) => ({ id, name })) : [],
    unsorted: await unsortedDocuments(db, personId, year),
    children,
    questions: questionsFor(possible),
    household,
    filed: filing
      ? {
          type: filing.snapshot.type, version: filing.version, filedOn: filing.filedOn,
          taxSen: filing.snapshot.assessment?.taxSen ?? 0, ruleRevision: filing.snapshot.ruleRevision,
          changed: canonical(filing.snapshot.input) !== canonical(input),
        }
      : null,
  }
  return { ...view, next: nextStep(view, today) }
}

/** Years with anything recorded that also have rules, plus this year. */
export async function yearsFor(db: Db, personId: string, today: string): Promise<number[]> {
  const now = yearOf(today)
  const { sources, totals } = await sourcesOf(db, personId)
  const [c] = await db.select({ from: min(claims.year), to: max(claims.year) }).from(claims).where(eq(claims.personId, personId))
  const [d] = await db.select({ from: min(documents.year) }).from(documents).where(eq(documents.personId, personId))
  const first = Math.min(now, ...sources.map(s => yearOf(s.startDate)), ...totals.map(t => t.year), c?.from ?? now, d?.from ?? now)
  const last = Math.max(now, c?.to ?? now)
  return ruleYears().filter(y => y >= first && y <= last).reverse()
}

/** Last year stays open first until it is filed or its last filing date passes. */
export async function defaultYear(db: Db, personId: string, today: string): Promise<number> {
  const now = yearOf(today)
  const previous = rulesFor(now - 1)
  const latest = ruleYears().filter(y => y <= now).at(-1) ?? now
  if (!previous || today > (previous.filing.B.online ?? `${now}-07-15`)) return latest
  if (!(await sourcesIn(db, personId, now - 1)).length) return latest
  const filed = await db.select({ year: filings.year }).from(filings).where(and(eq(filings.personId, personId), eq(filings.year, now - 1))).limit(1)
  return filed.length ? latest : now - 1
}

/** Reliefs, with where the rules put them, for choosing what a receipt is for. */
export function claimChoices(year: number) {
  const rules = rulesOrRefuse(year)
  const choices = flattenReliefs(rules.reliefs).filter(r => !r.automatic && r.claimable !== false)
    .map(r => ({ code: r.code, name: r.name, covers: r.covers ?? null, notes: r.notes ?? null, claimants: claimantsIn(r.eligibility) }))
  return [...choices, ...Object.entries(otherClaimNames).map(([code, name]) => ({ code, name, covers: null, notes: null, claimants: null }))]
}

