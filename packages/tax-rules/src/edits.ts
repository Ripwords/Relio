import { z } from 'zod'
import { z as z4 } from 'zod/v4'
import { figuresIn, hasFigure, passagesOf, plain, quoteProblem, showFigure, sourceOf, toSen, type Source, type Unit } from './figures'
import { findRelief, flattenReliefs, offCodes } from './find'
import {
  bandsSchema, claimants, donationsSchema, educationLevels, factKeys, maritalStatuses, rebatesSchema, reliefValueSchema, ruleSetSchema,
  type Cap, type Claimant, type DocumentKind, type EducationLevel, type FactKey, type MaritalStatus, type Predicate, type ReliefRule,
  type ReliefValue, type RuleSet,
} from './schema'

export const TAX_RATES = 'TAX_RATES'
export const REBATES = 'REBATES'
export const DONATIONS = 'DONATIONS'
/** Starts the code of every relief the owner adds, so it can never meet a shipped one. */
export const OWN_PREFIX = 'OWN_'
export const isOwn = (target: string): boolean => target.startsWith(OWN_PREFIX)
const isRelief = (target: string): boolean => target !== TAX_RATES && target !== REBATES && target !== DONATIONS

// ---- Edits

const editValueSchema = z.union([reliefValueSchema, bandsSchema, rebatesSchema, donationsSchema])
/** The whole of one target, in the units of the rules. */
export type EditValue = z.infer<typeof editValueSchema>

export const ruleEditSchema = z.object({
  id: z.string().min(1),
  year: z.number().int(),
  /** A relief code, TAX_RATES, REBATES or DONATIONS. */
  target: z.string().min(1),
  action: z.enum(['change', 'add', 'off']),
  /** Null only when switching off. */
  value: editValueSchema.nullable(),
  /** The shipped value this was made from. Null for an added relief. */
  base: editValueSchema.nullable(),
  /** The heading an added relief sits under. Null for the top level. */
  parent: z.string().nullable(),
  source: z.object({ title: z.string().min(1), url: z.string().url().nullable(), quotes: z.array(z.string()) }),
  createdAt: z.string().datetime(),
})
export type RuleEdit = z.infer<typeof ruleEditSchema>

/** What `describeEdit` needs, so a change can be described before it is saved. */
export type EditContent = Pick<RuleEdit, 'target' | 'action' | 'value' | 'parent'>

export interface AppliedEdits {
  rules: RuleSet
  /** The edits in force. Older edits of the same target are in no list. */
  applied: RuleEdit[]
  /** Edits in force that were made from a value Relio has since changed. */
  conflicts: { edit: RuleEdit, shipped: EditValue }[]
  dropped: { edit: RuleEdit, reason: string }[]
}

/** Thrown inside this file only. The message is shown to the person. */
class Refusal extends Error {}
function attempt<T>(work: () => T): { done: T } | { reason: string } {
  try { return { done: work() } }
  catch (error) {
    if (error instanceof Refusal) return { reason: error.message }
    throw error
  }
}
const refuseIf = (problem: unknown, reason: string): void => { if (problem) throw new Refusal(reason) }

/** The value an edit of this target starts from. Null when the rules do not have it. */
export function valueIn(rules: RuleSet, target: string): EditValue | null {
  if (target === TAX_RATES) return rules.bands
  if (target === REBATES) return rules.rebates
  if (target === DONATIONS) return rules.donations
  const relief = findRelief(rules, target)
  if (!relief) return null
  const { children: _children, off: _off, ...value } = relief
  return value
}

/** Stored values come back with their keys in another order. Where a rule is cited from is not part of the rule. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (key, v: unknown) => key === 'source'
    ? undefined
    : typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v)
}
/** The same rule, wherever each is cited from. */
export const sameRule = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b)

const missingRelief = (rules: RuleSet): string => `This relief is not in the ${rules.year} rules.`

// ---- Conditions, as a flat list

type Group = Extract<Predicate, { of: Predicate[] }>
type Leaf = Exclude<Predicate, Group>
const isGroup = (p: Predicate): p is Group => p.op === 'all' || p.op === 'any'
/** One condition. Any one of its parts is enough. */
export type Clause = Leaf[]

/** Every clause must hold. Any tree of all and any can be written this way. */
export function clausesOf(p: Predicate | undefined): Clause[] {
  if (!p) return []
  if (!isGroup(p)) return [[p]]
  if (p.op === 'all') return p.of.flatMap(clausesOf)
  return p.of.map(clausesOf).reduce<Clause[]>((made, part) => made.flatMap(a => part.map(b => [...a, ...b])), [[]])
}

function treeOf(clauses: Clause[]): Predicate | undefined {
  const parts = clauses.map((clause): Predicate => clause.length === 1 && clause[0] ? clause[0] : { op: 'any', of: clause })
  return parts.length > 1 ? { op: 'all', of: parts } : parts[0]
}

const whoIn = (clause: Clause): Claimant[] | null => clause.length === 1 && clause[0]?.op === 'claimant' ? clause[0].in : null
const claimantsOf = (clauses: Clause[]): Claimant[] | null => clauses.map(whoIn).find(who => who !== null) ?? null
const conditionsOf = (clauses: Clause[]): Clause[] => clauses.filter(c => !whoIn(c))
const clauseKey = (clause: Clause): string =>
  clause.map(leaf => canonical('in' in leaf ? { ...leaf, in: [...leaf.in].sort() } : leaf)).sort().join('|')
const clausesKey = (clauses: Clause[]): string => clauses.map(clauseKey).sort().join('&')

/** The conditions of a relief other than who it is for, in words. A proposal names one by its place here, from 1. */
export const conditionsIn = (relief: Pick<ReliefRule, 'eligibility'>): string[] =>
  conditionsOf(clausesOf(relief.eligibility)).map(c => describeCondition({ op: 'any', of: c }))

/** Who a relief is for, and its other conditions in the order of `conditionsIn`. */
export function readEligibility(old: Predicate | undefined): { claimants: Claimant[] | null, conditions: Clause[] } {
  const clauses = clausesOf(old)
  return { claimants: claimantsOf(clauses), conditions: conditionsOf(clauses) }
}

/** The opposite of `readEligibility`. Gives back the tree itself when nothing changed, so it compares as equal. */
export function writeEligibility(old: Predicate | undefined, next: { claimants: Claimant[] | null, conditions: Clause[] }): Predicate | undefined {
  const before = clausesOf(old)
  const who = next.claimants
  const people = claimantsOf(before)
  const kept = who && people && sameRule([...new Set(who)].sort(), [...people].sort())
  const whoClauses: Clause[] = kept ? before.filter(whoIn) : who ? [[{ op: 'claimant', in: claimants.filter(c => who.includes(c)) }]] : []
  const conditions = new Map(next.conditions.map(c => [clauseKey(c), c]))
  const clauses = [...whoClauses, ...conditions.values()]
  return clausesKey(clauses) === clausesKey(before) ? old : treeOf(clauses)
}

function neverMet(leaf: Leaf): boolean {
  switch (leaf.op) {
    case 'dependentAge': return (leaf.max ?? Infinity) < Math.max(0, leaf.min ?? 0)
    case 'dependentUnderAgeInYear': return leaf.age < 1
    case 'onceBetween': return leaf.from > leaf.to
    case 'housingInterest': return leaf.signedFrom > leaf.signedTo || leaf.years < 1
    default: return false
  }
}

// ---- Applying

/** What the schema allows but the engine would read wrongly. */
function checkRelief(value: ReliefValue, siblings: ReliefRule[], inside: number): void {
  const { cap } = value
  const clauses = clausesOf(value.eligibility)
  const who = claimantsOf(clauses)
  if (cap.kind === 'perDependent') {
    refuseIf(inside, 'A relief with others inside it needs one limit, not a limit for each child.')
    refuseIf(!value.automatic, 'A limit for each child works only for a relief that is given without a claim.')
    refuseIf(who && !who.includes('child'), 'A limit for each child works only for a relief that is for a child.')
  }
  if (cap.kind === 'byPropertyPrice') {
    refuseIf(cap.tiers.some((t, i) => i > 0 && t.maxPriceSen <= (cap.tiers[i - 1]?.maxPriceSen ?? 0)), 'The home prices must go up from one limit to the next.')
  }
  refuseIf(value.fillsInto?.some(code => code === value.code || !siblings.some(s => s.code === code)), 'It uses what is left of a relief that is not beside it.')
  refuseIf(clauses.flat().some(neverMet), 'One of the conditions can never be met.')
  const aboutChild = clauses.some(c => c.every(leaf => leaf.op.startsWith('dependent')))
  refuseIf(aboutChild && !(who?.length === 1 && who[0] === 'child'), 'A condition about a child works only when the relief is for a child and nobody else.')
}

function setRelief(rules: RuleSet, value: ReliefValue, target: string, parent: string | null): void {
  refuseIf(value.code !== target, 'The code of a relief cannot change.')
  const holder = [rules.reliefs, ...flattenReliefs(rules.reliefs).map(r => r.children ?? [])].find(list => list.some(r => r.code === target))
  if (holder) {
    const at = holder.findIndex(r => r.code === target)
    const children = holder[at]?.children
    // At the top level the engine does not let one relief use another's limit.
    checkRelief(value, holder === rules.reliefs ? [] : holder, children?.length ?? 0)
    holder[at] = { ...value, ...(children && { children }) }
    return
  }
  const heading = parent === null ? null : rules.reliefs.find(r => r.code === parent && r.children?.length)
  refuseIf(heading === undefined, 'There is no such heading to put it under.')
  checkRelief(value, heading?.children ?? [], 0)
  const list = heading?.children ?? rules.reliefs
  list.push(value)
}

interface Cite { key: string, title: string, url: string | null }

/** New rules with one target replaced. Throws a Refusal when they would not hold together. */
function withValue(rules: RuleSet, target: string, value: EditValue, parent: string | null, cite: Cite): RuleSet {
  const copy = structuredClone(rules)
  const wrong = 'This change holds the wrong kind of rule.'
  // Not the parsed value, because parsing puts the keys in another order.
  const next = structuredClone(value)
  copy.sources[cite.key] = { title: cite.title, url: cite.url }
  if (target === TAX_RATES) {
    if (!Array.isArray(next)) throw new Refusal(wrong)
    refuseIf(next.some((b, i) => i === 0 ? b.fromSen !== 0 : b.fromSen <= (next[i - 1]?.fromSen ?? 0)), 'The first rate must start at zero and each one after it must start higher.')
    copy.bands = next
  }
  else if (target === REBATES) {
    if (!('selfSen' in next)) throw new Refusal(wrong)
    copy.rebates = { ...next, source: cite.key }
  }
  else if (target === DONATIONS) {
    if (!('capPercentOfIncome' in next)) throw new Refusal(wrong)
    refuseIf(next.capPercentOfIncome < 0 || next.capPercentOfIncome > 100, 'The share of income must be between 0% and 100%.')
    copy.donations = { ...next, source: cite.key }
  }
  else {
    if (!('code' in next)) throw new Refusal(wrong)
    setRelief(copy, { ...next, source: cite.key }, target, parent)
  }
  refuseIf(!ruleSetSchema.safeParse(copy).success, 'The rules cannot hold this change.')
  return copy
}

function checkAlone(rules: RuleSet, edit: RuleEdit): void {
  refuseIf(!ruleEditSchema.safeParse(edit).success, 'This change is not in a form that can be read.')
  refuseIf(edit.year !== rules.year, `This change is for ${edit.year}, not ${rules.year}.`)
  if (edit.action === 'off') refuseIf(!isRelief(edit.target), 'Only a relief can be switched off.')
  else refuseIf(!edit.value, 'This change does not say what the new rule is.')
  if (edit.action === 'add') refuseIf(!isOwn(edit.target), `The code of an added relief must start with ${OWN_PREFIX}.`)
  else if (!isOwn(edit.target)) refuseIf(!valueIn(rules, edit.target), missingRelief(rules))
}

/**
 * The shipped rules with the owner's edits over them. The newest edit of a target that still works applies.
 * Pass only edits that have not been undone.
 */
export function applyEdits(rules: RuleSet, edits: readonly RuleEdit[]): AppliedEdits {
  const result: AppliedEdits = { rules: structuredClone(rules), applied: [], conflicts: [], dropped: [] }
  const readable = edits.filter((edit) => {
    const alone = attempt(() => checkAlone(rules, edit))
    if ('reason' in alone) result.dropped.push({ edit, reason: alone.reason })
    return !('reason' in alone)
  }).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : 1))

  const byTarget = new Map<string, RuleEdit[]>()
  for (const edit of readable) byTarget.set(edit.target, [...byTarget.get(edit.target) ?? [], edit])
  // Added reliefs first, because a change to a built-in one may name them.
  const groups = [...byTarget].sort(([a], [b]) => Number(isOwn(b)) - Number(isOwn(a)))

  const use = (edit: RuleEdit): void => {
    result.applied.push(edit)
    const shipped = valueIn(rules, edit.target)
    if (!shipped || !edit.base || sameRule(edit.base, shipped) || (edit.action !== 'off' && sameRule(edit.value, shipped))) return
    result.conflicts.push({ edit, shipped })
  }
  for (const [target, group] of groups) {
    const added = group.find(e => e.action === 'add')
    let off: RuleEdit | null = null
    for (const edit of group.toReversed()) {
      if (edit.action === 'off') {
        off ??= edit
        continue
      }
      const { value, source } = edit
      if (!value) continue
      const placed = attempt(() => {
        refuseIf(isOwn(target) && !added, 'The relief this changes is no longer there.')
        const parent = edit.action === 'add' ? edit.parent : added?.parent ?? null
        return withValue(result.rules, target, value, parent, { key: `EDIT_${edit.id}`, title: source.title, url: source.url })
      })
      if ('reason' in placed) {
        result.dropped.push({ edit, reason: placed.reason })
        continue
      }
      result.rules = placed.done
      use(edit)
      break
    }
    if (!off) continue
    const relief = findRelief(result.rules, target)
    if (relief) {
      relief.off = true
      use(off)
    }
    else result.dropped.push({ edit: off, reason: 'The relief this switches off is no longer there.' })
  }
  return result
}

// ---- Proposals from text

// Written with zod/v4, which the AI library turns into JSON Schema. Services refuse recursion, optional keys, number
// limits and too many unions, so whatever they cannot promise is checked in `checkProposals`.

const quote = z4.string().describe('Words copied exactly from the text that show this change.')
const conditionSchema = z4.union([
  z4.object({ op: z4.literal('fact'), key: z4.enum(factKeys), is: z4.boolean() }),
  z4.object({ op: z4.literal('maritalStatus'), in: z4.array(z4.enum(maritalStatuses)) }),
  z4.object({ op: z4.literal('jointAssessment') }),
  z4.object({ op: z4.literal('gender'), is: z4.enum(['female', 'male']) }),
  z4.object({
    op: z4.literal('dependentAge').describe('Age of the child on 31 December, both ends included.'),
    min: z4.number().nullable(), max: z4.number().nullable(),
  }),
  z4.object({ op: z4.literal('dependentUnderAgeInYear').describe('The child is under this age at some time in the year.'), age: z4.number() }),
  z4.object({ op: z4.literal('dependentEducation'), in: z4.array(z4.enum(educationLevels)) }),
  z4.object({ op: z4.literal('dependentFact'), key: z4.enum(['isDisabled', 'isMarried', 'incomeExceedsRelief']), is: z4.boolean() }),
  z4.object({ op: z4.literal('onceEveryYears').describe('At most one claim in this many years.'), years: z4.number() }),
  z4.object({ op: z4.literal('onceBetween').describe('One claim from the first year to the last.'), from: z4.number(), to: z4.number() }),
  z4.object({
    op: z4.literal('housingInterest').describe('Home agreement signed between two dates, for some years in a row.'),
    signedFrom: z4.string().describe('YYYY-MM-DD'), signedTo: z4.string().describe('YYYY-MM-DD'), years: z4.number(),
  }),
])

/** One target the text changes, as a model returns it. Only what changes is listed. Money is in ringgit. */
export const proposalSchema = z4.object({
  action: z4.enum(['change', 'add', 'off']),
  code: z4.string().nullable().describe('The code of the relief, or TAX_RATES, REBATES or DONATIONS. Null when adding a relief.'),
  parent: z4.string().nullable().describe('The heading a new relief goes under, or null.'),
  wording: z4.array(z4.object({
    part: z4.enum(['name', 'covers', 'notes']), text: z4.string().describe('The whole new wording. Empty to remove it.'), quote,
  })),
  limits: z4.array(z4.object({
    kind: z4.enum(['fixed', 'perDependent', 'byPropertyPrice']),
    homeUpTo: z4.number().nullable().describe('Highest home price in ringgit, for byPropertyPrice only.'),
    amount: z4.number().describe('Ringgit, as printed.'), quote,
  })),
  claimants: z4.object({ who: z4.array(z4.enum(claimants)).describe('Everyone the relief can be for.'), quote }).nullable(),
  conditions: z4.array(z4.object({
    replaces: z4.number().nullable().describe('The number of the present condition this replaces, or null for a new one.'),
    anyOf: z4.array(conditionSchema).describe('Usually one. With several, any one is enough. Empty removes the replaced condition.'),
    quote,
  })).describe('Every condition must hold.'),
  checkYourself: z4.array(z4.object({ text: z4.string(), quote })).describe('Conditions that none of the others can express, in plain words.'),
  rates: z4.array(z4.object({
    above: z4.number().describe('The rate applies to income above this many ringgit.'),
    percent: z4.number().nullable().describe('Null removes this step.'), quote,
  })),
  rebates: z4.array(z4.object({ part: z4.enum(['self', 'spouse', 'incomeLimit']), amount: z4.number(), quote })),
  donations: z4.object({ percent: z4.number(), quote }).nullable(),
  offQuote: z4.string().nullable().describe('For action off: the words that end the relief.'),
})
export type Proposal = z4.infer<typeof proposalSchema>
/** What to ask a model for: services want an object at the top. */
export const proposalsSchema = z4.object({ proposals: z4.array(proposalSchema) })

/** An edit still to be approved. Saving it adds an id, a time, and `quotes` moves into its source. */
export type EditDraft = Omit<RuleEdit, 'id' | 'createdAt' | 'source'> & { quotes: string[] }

export interface CheckedProposals {
  accepted: (EditDraft & { proposal: Proposal })[]
  refused: { proposal: Proposal, name: string, reason: string }[]
  /** The rules already say this. */
  unchanged: Proposal[]
}

const WORDS: Record<number, string[]> = Object.fromEntries([
  ['one', 'satu'], ['two', 'dua'], ['three', 'tiga'], ['four', 'empat'], ['five', 'lima'], ['six', 'enam'], ['seven', 'tujuh'],
  ['eight', 'lapan'], ['nine', 'sembilan'], ['ten', 'sepuluh'], ['eleven', 'sebelas'], ['twelve', 'dua belas'], ['thirteen', 'tiga belas'],
  ['fourteen', 'empat belas'], ['fifteen', 'lima belas'], ['sixteen', 'enam belas'], ['seventeen', 'tujuh belas'], ['eighteen', 'lapan belas'],
  ['nineteen', 'sembilan belas'], ['twenty', 'dua puluh'],
].map((words, i) => [i + 1, words]))

/** An age, a year or a number of years. Acts write the small ones as words. */
function hasCount(words: string, n: number): boolean {
  const digits = String(n).replace('.', '\\.')
  if (new RegExp(`(?<!\\d|\\d[.,]|RM ?)${digits}(?!\\d|[.,]\\d| ?%| ?per ?cent| ?peratus)`, 'i').test(words)) return true
  return (WORDS[n] ?? []).some(word => new RegExp(
    `(?<!\\w|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)-|puluh )${word}(?!\\w|-(?:one|two|three|four|five|six|seven|eight|nine)\\b| (?:hundred|thousand|million|belas|puluh|ratus|ribu|juta)\\b)`,
    'i').test(words))
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const BULAN = ['Januari', 'Februari', 'Mac', 'April', 'Mei', 'Jun', 'Julai', 'Ogos', 'September', 'Oktober', 'November', 'Disember']
const partsOf = (date: string): [number, number, number] => [Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10))]
function showDate(date: string): string {
  const [year, month, day] = partsOf(date)
  return `${day} ${MONTHS[month - 1] ?? ''} ${year}`
}
function hasDate(words: string, date: string): boolean {
  const [year, month, day] = partsOf(date)
  const name = `(?:${MONTHS[month - 1]}|${BULAN[month - 1]})`
  return new RegExp(`(?<!\\d)(?:0?${day}(?:st|nd|rd|th)?(?: day of)? ${name},? ${year}|${name} 0?${day}(?:st|nd|rd|th)?,? ${year}|0?${day}[/.-]0?${month}[/.-]${year}|${date})(?!\\d)`, 'i').test(words)
}
const isDate = (value: string): boolean => z.string().date().safeParse(value).success

/** The first figure in new wording that neither the quote nor the old wording has. */
function strayFigure(text: string, quoted: string, old: string): string | null {
  const allowed = [plain(quoted), plain(old)]
  for (const { text: found, value, rm, million, percent } of figuresIn(plain(text))) {
    const known = allowed.some(from => percent
      ? hasFigure(from, value, 'percent')
      : rm || million ? hasFigure(from, value, 'rm') : hasCount(from, value) || hasFigure(from, value, 'rm'))
    if (!known) return found.trim()
  }
  return null
}

function leafOf(condition: Proposal['conditions'][number]['anyOf'][number]): Leaf {
  if (condition.op !== 'dependentAge') return condition
  const { min, max } = condition
  refuseIf(min === null && max === null, 'It has an empty condition.')
  return { op: 'dependentAge', ...(min !== null && { min }), ...(max !== null && { max }) }
}

const BELONGS: Record<string, (keyof Proposal)[]> = {
  [TAX_RATES]: ['rates'], [REBATES]: ['rebates'], [DONATIONS]: ['donations'],
}
const RELIEF_PARTS: (keyof Proposal)[] = ['wording', 'limits', 'claimants', 'conditions', 'checkYourself']
const ALL_PARTS: (keyof Proposal)[] = [...RELIEF_PARTS, 'rates', 'rebates', 'donations']

const REBATE_KEYS = { self: 'selfSen', spouse: 'spouseSen', incomeLimit: 'chargeableLimitSen' } as const
const CHECK = 'Check this yourself:'

// ---- Which relief a quote is about

/** Words that say nothing about which relief is meant. */
const SMALL = new Set([
  'the', 'and', 'or', 'for', 'to', 'of', 'in', 'a', 'an', 'as', 'is', 'are', 'be', 'was', 'were', 'will', 'has', 'have', 'you', 'your', 'it', 'its', 'on', 'at', 'by',
  'up', 'per', 'with', 'from', 'that', 'this', 'which', 'who', 'not', 'any', 'all', 'each', 'only', 'also', 'than', 'more', 'less', 'rm', 'relief', 'own',
])
/** So "expenses" meets "expense", and "disabled" meets "disable". */
function stem(word: string): string {
  let w = word.length > 3 && !word.endsWith('ss') ? word.replace(/s$/, '') : word
  if (w.length > 5) w = w.replace(/(?:ing|ed)$/, '')
  return w.length > 4 ? w.replace(/e$/, '') : w
}
const wordsIn = (text: string): string[] =>
  [...new Set((text.toLowerCase().match(/\p{L}+|\d[\d,.]*\d|\d/gu) ?? []).filter(w => !SMALL.has(w)).map(stem))]
/** The amounts of a limit, in ringgit. */
const amountsOf = (cap: Cap): number[] => (cap.kind === 'byPropertyPrice' ? cap.tiers.map(t => t.sen) : [cap.sen]).map(sen => sen / 100)

const FROM = /(?:\bfrom|\bdaripada)\s*$/i
const TO = /^\s*(?:\([^)]*\)\s*)?(?:to|kepada|->|→)\s*$/i
/** In "from 8,000 to 9,000", the figures a change to `value` starts from: 8,000 for 9,000. */
function startsOf(passage: string, value: number): number[] {
  const all = figuresIn(passage)
  return all.flatMap((f, i) => {
    const next = all[i + 1]
    return next?.value === value && FROM.test(passage.slice(0, f.at)) && TO.test(passage.slice(f.end, next.at)) ? [f.value] : []
  })
}
/** The same words give `value` only as what a figure was, never as what it becomes. */
function isOldFigure(passage: string, value: number): boolean {
  const all = figuresIn(passage)
  const found = all.filter(f => !f.percent && !f.year && f.value === value)
  return found.length > 0 && found.every((f) => {
    const next = all[all.indexOf(f) + 1]
    return next !== undefined && FROM.test(passage.slice(0, f.at)) && TO.test(passage.slice(f.end, next.at))
  })
}

const NOT_ABOUT = 'The quoted words do not show that this is about this relief.'

/** Works out the new value of one target and collects the quotes that carry it. */
class Reader {
  readonly quotes: string[] = []
  constructor(private readonly source: Source, private readonly rules: RuleSet) {}

  /** The plain form of a quote that is really in the text. */
  quote(words: string): string {
    const problem = quoteProblem(words, this.source.text)
    if (problem) throw new Refusal(problem)
    if (!this.quotes.includes(words)) this.quotes.push(words)
    return plain(words)
  }

  figure(words: string, value: number, unit: Unit): void {
    refuseIf(!hasFigure(this.quote(words), value, unit), `The figure ${showFigure(unit, value)} is not in the quoted words.`)
  }

  /**
   * Whether one row or sentence is about this relief and no other. It is when it gives the amount the relief has now and
   * fits its name better than that of any other relief with the same amount, or when it holds its whole name and no word
   * of another relief's.
   */
  private isAbout(passage: string, relief: ReliefValue, now: number[]): boolean {
    const words = new Set(wordsIn(passage))
    const name = wordsIn(relief.name)
    const own = new Set([...name, ...wordsIn(relief.code.replaceAll('_', ' '))])
    const others = flattenReliefs(this.rules.reliefs).filter(r => r.code !== relief.code)
    const fit = (of: string[]): number => of.filter(w => words.has(w)).length / Math.max(1, of.length)
    // A word of the code alone is the weakest fit there is.
    const mine = fit(name) || ([...own].some(w => words.has(w)) ? Number.EPSILON : 0)
    const given = now.filter(amount => hasFigure(passage, amount, 'rm'))
    const rivals = others.filter(o => amountsOf(o.cap).some(a => given.includes(a)))
    if (given.length && mine > 0 && rivals.every(o => fit(wordsIn(o.name)) < mine)) return true
    return name.length > 0 && name.every(w => words.has(w)) && !others.some(o => wordsIn(o.name).some(w => !own.has(w) && words.has(w)))
  }

  /** A new limit for a relief that is in the rules, which has the amounts `now`. */
  limit(words: string, value: number, relief: ReliefValue | null, now: number[]): void {
    this.figure(words, value, 'rm')
    if (!relief) return
    const passages = passagesOf(plain(words), this.source).filter(p => hasFigure(p, value, 'rm'))
    const news = passages.filter(p => !isOldFigure(p, value))
    refuseIf(!news.length, `The figure ${showFigure('rm', value)} is given by the quoted words as the one before the change, not after it.`)
    // Words that change another figure are about another relief, or about this one as it no longer is.
    const fitting = news.filter(p => startsOf(p, value).every(start => now.includes(start)))
    const [start] = news.flatMap(p => startsOf(p, value))
    refuseIf(!fitting.length && start !== undefined, `The quoted words change a figure of ${showFigure('rm', start ?? 0)}, which is not what this relief has now.`)
    refuseIf(!fitting.some(p => this.isAbout(p, relief, now)), NOT_ABOUT)
  }

  /** Words that end a relief. */
  ends(words: string, relief: ReliefValue): void {
    refuseIf(!passagesOf(this.quote(words), this.source).some(p => this.isAbout(p, relief, amountsOf(relief.cap))), NOT_ABOUT)
  }

  /** "Above 35,000" is also printed as "from 35,001". */
  step(words: string, above: number): void {
    const quoted = this.quote(words)
    refuseIf(!hasFigure(quoted, above, 'rm') && !hasFigure(quoted, above + 1, 'rm'), `The figure ${showFigure('rm', above)} is not in the quoted words.`)
  }

  wording(text: string, words: string, old: string): string {
    const stray = strayFigure(text, this.quote(words), old)
    refuseIf(stray, `The new wording has a figure, ${stray}, that is not in the quoted words.`)
    return text.trim()
  }

  leaf(leaf: Leaf, words: string, replaced: Clause): void {
    const old = new Map(replaced.filter(l => l.op === leaf.op).flatMap(l => Object.entries(l)))
    for (const [key, value] of Object.entries(leaf)) {
      if (old.get(key) === value) continue
      if (typeof value === 'number') refuseIf(!hasCount(plain(words), value), `The figure ${value} is not in the quoted words.`)
      // Anything else that is not a date is left for the schema to refuse.
      if ((key === 'signedFrom' || key === 'signedTo') && typeof value === 'string' && isDate(value)) {
        refuseIf(!hasDate(plain(words), value), `The date ${showDate(value)} is not in the quoted words.`)
      }
    }
  }
}

function once(keys: (string | number | null)[]): void {
  refuseIf(new Set(keys).size !== keys.length, 'It sets the same figure twice.')
}

function newBands(read: Reader, bands: RuleSet['bands'], rates: Proposal['rates']): RuleSet['bands'] {
  once(rates.map(r => r.above))
  const next = new Map(bands.map(b => [b.fromSen, b.rateBp]))
  for (const { above, percent, quote: words } of rates) {
    const fromSen = toSen(above)
    const old = next.get(fromSen)
    if (percent === null) {
      refuseIf(old === undefined, 'It removes a tax rate that is not there.')
      read.step(words, above)
      next.delete(fromSen)
    }
    else if (old !== toSen(percent)) {
      if (old === undefined) read.step(words, above)
      read.figure(words, percent, 'percent')
      next.set(fromSen, toSen(percent))
    }
  }
  return [...next].map(([fromSen, rateBp]) => ({ fromSen, rateBp })).sort((a, b) => a.fromSen - b.fromSen)
}

/** `relief` is the one whose limit this is, or null for a new one. */
function newCap(read: Reader, relief: ReliefValue | null, limits: Proposal['limits']): Cap {
  const old = relief?.cap ?? null
  const [first] = limits
  if (!first) {
    if (!old) throw new Refusal('A new relief needs one limit.')
    return old
  }
  const { kind } = first
  refuseIf(limits.some(l => l.kind !== kind) || (old && old.kind !== kind), 'The kind of limit cannot be changed from text.')
  once(limits.map(l => l.homeUpTo))
  if (kind !== 'byPropertyPrice') {
    refuseIf(limits.length > 1 || first.homeUpTo !== null, 'This relief has only one limit.')
    const sen = toSen(first.amount)
    if (old && 'sen' in old && old.sen === sen) return old
    read.limit(first.quote, first.amount, relief, old ? amountsOf(old) : [])
    return { kind, sen }
  }
  const tiers = new Map(old?.kind === 'byPropertyPrice' ? old.tiers.map(t => [t.maxPriceSen, t.sen]) : [])
  for (const { homeUpTo, amount, quote: words } of limits) {
    if (homeUpTo === null) throw new Refusal('It does not say which home price the limit is for.')
    const before = tiers.get(toSen(homeUpTo))
    if (before === toSen(amount)) continue
    if (before === undefined) read.figure(words, homeUpTo, 'rm')
    read.limit(words, amount, relief, before === undefined ? [] : [before / 100])
    tiers.set(toSen(homeUpTo), toSen(amount))
  }
  return { kind, tiers: [...tiers].map(([maxPriceSen, sen]) => ({ maxPriceSen, sen })).sort((a, b) => a.maxPriceSen - b.maxPriceSen) }
}

function newEligibility(read: Reader, old: Predicate | undefined, { claimants: who, conditions }: Proposal): Predicate | undefined {
  const before = clausesOf(old)
  const present = conditionsOf(before)
  const numbers = conditions.flatMap(c => c.replaces ?? [])
  refuseIf(numbers.some(n => !present[n - 1]), 'It changes a condition that is not there.')
  refuseIf(new Set(numbers).size !== numbers.length, 'It changes the same condition twice.')

  const swaps = new Map<Clause, Clause | null>()
  const added: Clause[] = []
  for (const { replaces, anyOf, quote: words } of conditions) {
    const replaced = replaces === null ? undefined : present[replaces - 1]
    refuseIf(!replaced && !anyOf.length, 'It has an empty condition.')
    const clause = anyOf.map(leafOf)
    if (clause.length && [replaced, ...before].some(c => c && clauseKey(c) === clauseKey(clause))) {
      // Already a condition, so only the one it replaces can go.
      if (!replaced || clauseKey(replaced) === clauseKey(clause)) continue
    }
    read.quote(words)
    for (const leaf of clause) read.leaf(leaf, words, replaced ?? [])
    if (replaced) swaps.set(replaced, clause.length ? clause : null)
    else added.push(clause)
  }

  const people = claimantsOf(before)
  let next = [...before.flatMap(c => swaps.has(c) ? [swaps.get(c) ?? []] : [c]), ...added].filter(c => c.length)
  if (who) {
    refuseIf(!who.who.length, 'It does not say who the relief is for.')
    if (!people || !sameRule([...new Set(who.who)].sort(), [...people].sort())) {
      read.quote(who.quote)
      const clause: Clause = [{ op: 'claimant', in: claimants.filter(c => who.who.includes(c)) }]
      const at = next.findIndex(c => whoIn(c))
      next = at === -1 ? [clause, ...next] : next.flatMap((c, i) => i === at ? [clause] : whoIn(c) ? [] : [c])
    }
  }
  // The tree as it was, so a relief that did not change compares as equal.
  return clausesKey(next) === clausesKey(before) ? old : treeOf(next)
}

function newRelief(read: Reader, old: ReliefValue | null, code: string, proposal: Proposal): ReliefValue {
  once(proposal.wording.map(w => w.part))
  const cap = newCap(read, old, proposal.limits)
  const perChild = !old && cap.kind === 'perDependent'
  const text: Partial<Record<'name' | 'covers' | 'notes', string>> = { name: old?.name, covers: old?.covers, notes: old?.notes }
  for (const { part, text: next, quote: words } of proposal.wording) {
    if (next.trim() !== (text[part] ?? '')) text[part] = read.wording(next, words, text[part] ?? '')
  }
  for (const { text: next, quote: words } of proposal.checkYourself) {
    const bare = next.trim().replace(/^check this yourself:\s*/i, '')
    refuseIf(!bare, 'It has an empty condition.')
    const line = `${CHECK} ${bare}${/[.!?]$/.test(bare) ? '' : '.'}`
    if (text.notes?.includes(line)) continue
    read.wording(bare, words, '')
    text.notes = [text.notes, line].filter(Boolean).join(' ')
  }
  if (!text.name) throw new Refusal('A relief needs a name.')
  const eligibility = newEligibility(read, old?.eligibility ?? (perChild ? { op: 'claimant', in: ['child'] } : undefined), proposal)
  const start: ReliefValue = old ?? { code, cap, name: text.name, source: '', ...(perChild && { automatic: true }) }
  const { name: _name, covers: _covers, notes: _notes, eligibility: _eligibility, ...rest } = start
  return {
    ...rest, cap, name: text.name, ...(text.covers && { covers: text.covers }), ...(text.notes && { notes: text.notes }), ...(eligibility && { eligibility }),
  }
}

/** A code for an added relief that nothing in `taken` has. */
export function ownCode(name: string, taken: Set<string>): string {
  const code = OWN_PREFIX + (name.normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || 'RELIEF')
  let free = code
  for (let n = 2; taken.has(free); n++) free = `${code}_${n}`
  return free
}

function shapeProblem(proposal: Proposal): string | null {
  const { error } = proposalSchema.safeParse(proposal)
  if (!error) return null
  const paths = error.issues.map(i => i.path)
  if (paths.some(p => p.includes('who'))) return 'It names someone the rules do not know.'
  if (paths.some(p => p.includes('anyOf'))) return 'It has a condition the rules cannot express.'
  return 'This proposal is not complete.'
}

/** Null when nothing would change. */
function draftFrom(rules: RuleSet, shipped: RuleSet, proposal: Proposal, source: Source, taken: Set<string>): EditDraft | null {
  const problem = shapeProblem(proposal)
  if (problem) throw new Refusal(problem)
  const read = new Reader(source, rules)
  const { action, parent } = proposal
  const name = proposal.wording.find(w => w.part === 'name')?.text.trim() ?? ''
  const target = action === 'add' ? ownCode(name, taken) : proposal.code ?? ''
  const old = action === 'add' ? null : valueIn(rules, target)
  refuseIf(action !== 'add' && !old, missingRelief(rules))
  const belongs = action === 'off' ? [] : BELONGS[target] ?? RELIEF_PARTS
  refuseIf(ALL_PARTS.some((part) => {
    const given = proposal[part]
    return !belongs.includes(part) && (Array.isArray(given) ? given.length > 0 : given !== null)
  }), 'It changes something that does not belong here.')
  const draft = { year: rules.year, target, action, base: action === 'add' ? null : valueIn(shipped, target), parent: action === 'add' ? parent : null, quotes: read.quotes }

  const isOff = offCodes(rules).has(target)
  if (action === 'off') {
    refuseIf(!isRelief(target), 'Only a relief can be switched off.')
    if (isOff) return null
    if (!proposal.offQuote) throw new Refusal('It does not quote the words that end this relief.')
    if (old && 'code' in old) read.ends(proposal.offQuote, old)
    return { ...draft, value: null }
  }
  refuseIf(isOff, 'This relief is switched off. Switch it on first.')

  let value: EditValue
  if (target === TAX_RATES) value = newBands(read, rules.bands, proposal.rates)
  else if (target === REBATES) {
    once(proposal.rebates.map(r => r.part))
    const next = { ...rules.rebates }
    for (const { part, amount, quote: words } of proposal.rebates) {
      if (next[REBATE_KEYS[part]] === toSen(amount)) continue
      read.figure(words, amount, 'rm')
      next[REBATE_KEYS[part]] = toSen(amount)
    }
    value = next
  }
  else if (target === DONATIONS) {
    const { donations } = proposal
    if (donations && donations.percent !== rules.donations.capPercentOfIncome) read.figure(donations.quote, donations.percent, 'percent')
    value = { ...rules.donations, ...(donations && { capPercentOfIncome: donations.percent }) }
  }
  else {
    const holder = flattenReliefs(rules.reliefs).find(r => r.children?.some(c => c.code === target))
    refuseIf(action === 'change' && parent !== null && parent !== holder?.code, 'A relief cannot be moved under another one.')
    refuseIf(action === 'add' && name && flattenReliefs(rules.reliefs).some(r => r.name.toLowerCase() === name.toLowerCase()), 'There is already a relief with this name.')
    value = newRelief(read, old && 'code' in old ? old : null, target, proposal)
  }
  if (old && sameRule(old, value)) return null
  withValue(rules, target, value, draft.parent, { key: 'EDIT_CHECK', title: 'Check', url: null })
  return { ...draft, value }
}

/**
 * Decides without trusting whoever drafted the proposals.
 * `rules` are the ones in use, with any edits. `shipped` are Relio's own, which each new edit is measured against later.
 */
export function checkProposals(rules: RuleSet, proposals: readonly Proposal[], text: string, shipped: RuleSet = rules): CheckedProposals {
  const result: CheckedProposals = { accepted: [], refused: [], unchanged: [] }
  const source = sourceOf(text)
  const taken = new Set([rules, shipped].flatMap(r => flattenReliefs(r.reliefs)).map(r => r.code))
  const seen = new Set<string>()
  for (const proposal of proposals) {
    const drafted = attempt(() => {
      const draft = draftFrom(rules, shipped, proposal, source, taken)
      refuseIf(draft && seen.has(draft.target), 'Another proposal changes the same rule.')
      return draft
    })
    if ('reason' in drafted) result.refused.push({ proposal, name: proposedName(rules, proposal), reason: drafted.reason })
    else if (!drafted.done) result.unchanged.push(proposal)
    else {
      result.accepted.push({ ...drafted.done, proposal })
      seen.add(drafted.done.target)
      taken.add(drafted.done.target)
    }
  }
  return result
}

const NAMES = new Map([[TAX_RATES, 'Tax rates'], [REBATES, 'Tax rebates'], [DONATIONS, 'Approved donations']])
/** What a target is called on screen. */
export const targetName = (rules: RuleSet, target: string): string => NAMES.get(target) ?? findRelief(rules, target)?.name ?? 'Unknown relief'
/** Reads a proposal that may not have the right shape. */
function proposedName(rules: RuleSet, proposal: Proposal): string {
  const shape = z.object({ code: z.string().nullable().catch(null), wording: z.array(z.object({ part: z.string(), text: z.string() })).catch([]) })
  const { data } = shape.safeParse(proposal)
  return data?.code ? targetName(rules, data.code) : data?.wording.find(w => w.part === 'name')?.text || 'Unknown relief'
}

// ---- Words

const list = (items: string[], join: 'and' | 'or'): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${join} ${items.at(-1)}`

const WHO: Record<Claimant, string> = { self: 'you', spouse: 'your spouse', child: 'your child', parent: 'your parent', grandparent: 'your grandparent' }
const MARITAL: Record<MaritalStatus, string> = { single: 'single', married: 'married', divorced: 'divorced', widowed: 'widowed' }
const STUDY: Record<EducationLevel, string> = {
  none: 'not studying', preTertiary: 'in school, matriculation or A-levels', tertiaryLocal: 'taking a diploma or degree in Malaysia', tertiaryOverseas: 'taking a degree outside Malaysia',
}
const PAPERS: Record<DocumentKind, string> = {
  officialReceipt: 'official receipt', medicalCertificate: 'doctor’s certificate or letter', bankStatement: 'bank statement', epfStatement: 'EPF statement',
  insuranceStatement: 'insurance statement for the year', birthDocument: 'birth certificate', courtOrder: 'court order or agreement', loanAgreement: 'loan agreement',
}
type YesNo = { yes: string, no: string }
const FACTS: Record<FactKey, YesNo> = {
  selfIsDisabled: { yes: 'you are registered as disabled', no: 'you are not registered as disabled' },
  spouseIsDisabled: { yes: 'your spouse is registered as disabled', no: 'your spouse is not registered as disabled' },
  spouseHasIncome: { yes: 'your spouse has income', no: 'your spouse has no income' },
  isCitizen: { yes: 'you are a Malaysian citizen', no: 'you are not a Malaysian citizen' },
  livedWithSpouseAllYear: { yes: 'you lived with your spouse all year', no: 'you did not live with your spouse all year' },
  propertyIsFirstHome: { yes: 'it is the first home you have owned', no: 'it is not the first home you have owned' },
  propertyIsRentedOut: { yes: 'the home is rented out', no: 'the home is not rented out' },
}
const CHILD_FACTS: Record<Extract<Predicate, { op: 'dependentFact' }>['key'], YesNo> = {
  isDisabled: { yes: 'the child is registered as disabled', no: 'the child is not registered as disabled' },
  isMarried: { yes: 'the child is married', no: 'the child is not married' },
  incomeExceedsRelief: { yes: 'the child’s own income is more than this relief', no: 'the child’s own income is not more than this relief' },
}

/** A condition in the taxpayer's words, without a capital or a full stop. */
export function describeCondition(p: Predicate): string {
  switch (p.op) {
    case 'all': return p.of.map(describeCondition).join(', and ')
    case 'any': {
      const parts = p.of.map(q => q.op === 'all' && q.of.length > 1 ? `(${describeCondition(q)})` : describeCondition(q))
      return parts.length > 1 ? `either ${list(parts, 'or')}` : parts.join('')
    }
    case 'fact': return FACTS[p.key][p.is ? 'yes' : 'no']
    case 'maritalStatus': return `you are ${list(p.in.map(s => MARITAL[s]), 'or')}`
    case 'jointAssessment': return 'you and your spouse choose joint assessment'
    case 'gender': return p.is === 'female' ? 'you are a woman' : 'you are a man'
    case 'claimant': return `it is for ${list(p.in.map(c => WHO[c]), 'or')}`
    case 'dependentAge': {
      const { min, max } = p
      if (min === undefined && max === undefined) return 'the child is of any age'
      const age = min === undefined ? `${max} or under` : max === undefined ? `${min} or over` : min === max ? `${min}` : `${min} to ${max}`
      return `the child is ${age} at the end of the year`
    }
    case 'dependentUnderAgeInYear': return `the child is under ${p.age} at some time in the year`
    case 'dependentEducation': return `the child is ${list(p.in.map(e => STUDY[e]), 'or')}`
    case 'dependentFact': return CHILD_FACTS[p.key][p.is ? 'yes' : 'no']
    case 'onceEveryYears': return `it is claimed at most once every ${p.years} years`
    case 'onceBetween': return `it is claimed at most once from ${p.from} to ${p.to}`
    case 'housingInterest':
      return `you signed the agreement for the home between ${showDate(p.signedFrom)} and ${showDate(p.signedTo)}, and it is within ${p.years} years in a row from the first year you paid interest`
    default: return p satisfies never
  }
}

const money = (sen: number): string => showFigure('rm', sen / 100)
const percent = (hundredths: number): string => showFigure('percent', hundredths / 100)
function describeCap(cap: Cap): string {
  switch (cap.kind) {
    case 'fixed': return money(cap.sen)
    case 'perDependent': return `${money(cap.sen)} for each child`
    case 'byPropertyPrice': return list(cap.tiers.map(t => `${money(t.sen)} for a home up to ${money(t.maxPriceSen)}`), 'and')
    default: return cap satisfies never
  }
}

/** The limit of a target in words. Null for tax rates, which have none. */
export function describeLimit(value: EditValue): string | null {
  if (Array.isArray(value)) return null
  if ('selfSen' in value) return `${money(value.selfSen)} for yourself, ${money(value.spouseSen)} for a spouse`
  if ('capPercentOfIncome' in value) return `${showFigure('percent', value.capPercentOfIncome)} of income`
  return describeCap(value.cap)
}

function moved(label: string, from: string | undefined, to: string | undefined): string[] {
  if (from === to) return []
  const line = from === undefined ? `now ${to}` : to === undefined ? `${from} no longer applies` : `from ${from} to ${to}`
  return [`${label}: ${line}${line.endsWith('.”') ? '' : '.'}`]
}
const yesNo = (value: boolean): string => value ? 'yes' : 'no'
const quoted = (text: string | undefined): string | undefined => text && `“${text}”`

function describeRelief(rules: RuleSet, old: Partial<ReliefValue>, value: ReliefValue): string[] {
  const [before, after] = [clausesOf(old.eligibility), clausesOf(value.eligibility)]
  const [had, has] = [before, after].map(c => new Map(conditionsOf(c).map(clause => [clauseKey(clause), clause])))
  const without = (a: Map<string, Clause> | undefined, b: Map<string, Clause> | undefined): string[] =>
    [...a ?? []].filter(([key]) => !b?.has(key)).map(([, clause]) => describeCondition({ op: 'any', of: clause }))
  const who = (clauses: Clause[]): string | undefined => {
    const people = claimantsOf(clauses)
    return people ? list(claimants.filter(c => people.includes(c)).map(c => WHO[c]), 'or') : undefined
  }
  const papers = (v: Partial<ReliefValue>): string | undefined => v.documents?.length ? list(v.documents.map(d => PAPERS[d]), 'and') : undefined
  const fills = (v: Partial<ReliefValue>): string | undefined => v.fillsInto?.length ? v.fillsInto.map(code => targetName(rules, code)).join(', then ') : undefined
  const rank = (v: Partial<ReliefValue>): string | undefined => v.exclusive && `place ${v.exclusive.priority} in the ${v.exclusive.group} group`
  return [
    ...old.name === undefined ? [] : moved('Name', quoted(old.name), quoted(value.name)),
    ...moved('Limit', old.cap && describeCap(old.cap), describeCap(value.cap)),
    ...moved('Covers', quoted(old.covers), quoted(value.covers)),
    ...moved('Who it is for', who(before), who(after)),
    ...without(had, has).map(words => `No longer a condition: ${words}.`),
    ...without(has, had).map(words => `New condition: ${words}.`),
    ...moved('Papers to keep', papers(old), papers(value)),
    ...moved('Notes', quoted(old.notes), quoted(value.notes)),
    ...moved('Given without a claim', yesNo(old.automatic === true), yesNo(value.automatic === true)),
    ...moved('Can be claimed itself', yesNo(old.claimable !== false), yesNo(value.claimable !== false)),
    ...moved('Only one of you and your spouse may claim it', yesNo(old.oneSpouseOnly === true), yesNo(value.oneSpouseOnly === true)),
    ...moved('When a child fits several reliefs', rank(old), rank(value)),
    ...moved('Uses what is left of', fills(old), fills(value)),
  ]
}

/** What an edit changes, old to new, one line each. `rules` are the ones it is made to. Empty when nothing changes. */
export function describeEdit(rules: RuleSet, { target, action, value, parent }: EditContent): string[] {
  if (action === 'off') {
    const inside = flattenReliefs(findRelief(rules, target)?.children ?? []).map(r => r.name)
    return [
      `${targetName(rules, target)} is switched off. Its claims stay but count for nothing.`,
      ...inside.length ? [`This also switches off what is inside it: ${list(inside, 'and')}.`] : [],
    ]
  }
  if (!value) return []
  if (Array.isArray(value)) {
    const [old, next] = [rules.bands, value].map(bands => new Map(bands.map(b => [b.fromSen, percent(b.rateBp)])))
    const steps = [...new Set([...old?.keys() ?? [], ...next?.keys() ?? []])].sort((a, b) => a - b)
    return steps.flatMap(from => moved(`Rate on income above ${money(from)}`, old?.get(from), next?.get(from)))
  }
  if ('selfSen' in value) {
    const { rebates } = rules
    return [
      ...moved('Rebate for yourself', money(rebates.selfSen), money(value.selfSen)),
      ...moved('Rebate for a spouse', money(rebates.spouseSen), money(value.spouseSen)),
      ...moved('Highest chargeable income for the rebates', money(rebates.chargeableLimitSen), money(value.chargeableLimitSen)),
    ]
  }
  if ('capPercentOfIncome' in value) {
    return moved('Limit as a share of income', showFigure('percent', rules.donations.capPercentOfIncome), showFigure('percent', value.capPercentOfIncome))
  }
  const old = valueIn(rules, target)
  if (old && 'code' in old) return describeRelief(rules, old, value)
  return [`New relief: ${value.name}${parent ? `, under ${targetName(rules, parent)}` : ''}.`, ...describeRelief(rules, {}, value)]
}

/** A year's rules as a list for whoever drafts proposals, with the codes and condition numbers a proposal names. */
export function describeRules(rules: RuleSet): string {
  const off = offCodes(rules)
  const lines = (reliefs: ReliefRule[], heading: string | null): string[] => reliefs.flatMap((relief) => {
    const { claimants: who } = readEligibility(relief.eligibility)
    const parts = [
      `${relief.code}: ${relief.name}`,
      ...off.has(relief.code) ? ['switched off'] : [],
      ...heading ? [`under ${heading}`] : [],
      ...relief.children?.length ? ['a heading'] : [],
      `limit ${describeCap(relief.cap)} (${relief.cap.kind})`,
      ...relief.covers ? [`covers: ${relief.covers}`] : [],
      ...who ? [`claimants: ${who.join(', ')}`] : [],
      ...conditionsIn(relief).map((words, i) => `condition ${i + 1}: ${words}`),
      ...relief.notes ? [`notes: ${relief.notes}`] : [],
    ]
    return [`- ${parts.join('; ')}`, ...lines(relief.children ?? [], relief.code)]
  })
  const { rebates, donations } = rules
  return [
    ...lines(rules.reliefs, null),
    `- ${TAX_RATES}: ${rules.bands.map(b => `${percent(b.rateBp)} above ${money(b.fromSen)}`).join(', ')}`,
    `- ${REBATES}: self ${money(rebates.selfSen)}, spouse ${money(rebates.spouseSen)}, incomeLimit ${money(rebates.chargeableLimitSen)}`,
    `- ${DONATIONS}: ${showFigure('percent', donations.capPercentOfIncome)} of income`,
  ].join('\n')
}
