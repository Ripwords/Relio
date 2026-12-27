import { ringgit } from './checks'
import {
  COVERAGE_NAMES, coverageOf, fileCoverage, filePremium,
  type Coverage, type CoverageChoice, type CoverageCode, type Insured, type PremiumKind,
} from '@relio/tax-rules'

/** One line of a premium statement as it is kept: what the reading copied, and what the person said. */
export interface PremiumLine {
  id: string
  label: string
  policyNo: string | null
  coverageType: string | null
  kind: PremiumKind
  insured: Insured | null
  amountSen: number | null
  issuedToOther: boolean
  chosen: CoverageCode | null
  said: Coverage | 'none' | null
  offered: string | null
  claimId: string | null
}

/** What gets a line that does not count out of where it is. */
export type LineAction = 'addChild' | 'sayCovers' | 'suggestAgain' | 'removeClaim'

/** What the person can say an unknown coverage type is. */
export const SAID_CHOICES: { value: Coverage | 'none', label: string }[] = [
  ...(['life', 'disability', 'lifeEducation', 'education', 'medical', 'criticalIllness', 'criticalIllnessFull'] as const).map(value => ({ value, label: COVERAGE_NAMES[value] })),
  { value: 'none', label: 'Something else, which does not count' },
]

export interface JudgedLine {
  id: string
  label: string
  policyNo: string | null
  amountSen: number | null
  /** The coverage type, as printed or as the person said. */
  type: string | null
  /**
   * `suggested`, `confirmed`: it has a claim, shown with the other claims. `notCounted`: it has none, and says why.
   * `wrong`: its claim is confirmed and the rules say it cannot count as it stands. The claim is the person's, so it is only said.
   */
  state: 'suggested' | 'confirmed' | 'notCounted' | 'wrong'
  claimId: string | null
  /** How much of it its claim counts. Null when it has none. */
  countsSen: number | null
  /** Why it does not count, or how it was filed when that takes saying. */
  reason: string | null
  /** What only the person knows that would let it count, as a question. */
  ask: string | null
  action: LineAction | null
  /** The reliefs the person may pick between, with the one in use. Empty when the rules leave no choice. */
  choices: (CoverageChoice & { picked: boolean })[]
  said: Coverage | 'none' | null
  /** Something only the person can check before confirming. */
  check: string | null
}

export interface Statement {
  documentId: string
  fileName: string
  vendor: string | null
  year: number
  /** Issued to someone else: `ask` until the person says whether they pay for it. Null when it is issued to them. */
  pays: 'ask' | 'yes' | 'no' | null
  lines: JudgedLine[]
}

export const PAYS_QUESTION = 'This statement is issued to someone else. Do you pay for this policy?'
export const PAYS_NOTE = 'Relief is given for a policy you took out, so the name on this statement may be questioned.'
export const PAID_BY_OTHER = 'Paid by someone else.'
const WAITING = 'Waiting for your answer above.'
const SAY_COVERS = 'Say what this covers.'
export const ALREADY_USED = 'This document is already used. Add this premium yourself if it is missing.'
export const NEEDS_CHILD = 'Needs your child as the beneficiary.'

/** Whether a statement has anything to say beyond the claims it made: a question, a line that does not count, or a choice. */
export const saysSomething = (s: Statement): boolean =>
  s.pays !== null || s.lines.some(l => l.state === 'notCounted' || l.state === 'wrong' || (l.state === 'suggested' && (l.choices.length > 0 || !!l.reason)))

/** The key a policy is remembered by: its number, letters and digits only. A statement that prints none is known by its document. */
export function policyKey(policyNo: string | null, documentId: string): string {
  const text = (policyNo ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return text.length >= 4 ? text : `document:${documentId}`
}

/** Words that are not part of a name: titles, and the words between a name and a parent's. */
const NOT_NAME = new Set(['BIN', 'BINTI', 'BTE', 'BT', 'B', 'BINTE', 'AL', 'AP', 'A', 'L', 'P', 'ANAK', 'SO', 'DO', 'S', 'O', 'D', 'MR', 'MRS', 'MS', 'MISS', 'MDM', 'MADAM', 'DR', 'EN', 'ENCIK', 'PUAN', 'PN', 'CIK', 'TUAN', 'HJ', 'HAJI', 'HAJAH', 'HJH', 'DATO', 'DATUK', 'DATIN', 'TAN', 'SRI'])
/** A statement in the name of a company is not in the name of another person. */
const COMPANY = /\b(?:SDN|BHD|BERHAD|ENTERPRISE|PLT|TRADING|LIMITED|LTD|HOLDINGS|RESOURCES|SERVICES)\b/
const nameWords = (name: string): string[] => name.toUpperCase().replace(/[^A-Z\s/@]/g, ' ').split(/[\s/@]+/).filter(Boolean)

/** How many single letters must be added, dropped or changed to turn one word into the other, up to `most`. */
function editsApart(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1))
    row = next
  }
  return row[b.length] ?? most + 1
}

/**
 * Whether a statement is plainly addressed to someone other than this person. Order, case, spacing and "bin", "binti" or "a/l" forms
 * make no difference, and neither does a name that is part of the other, or one or two letters apart. Anything unsure is not flagged:
 * a short name, one word, a company, or nothing printed.
 */
export function issuedToSomeoneElse(addressee: string | null | undefined, person: string): boolean {
  if (!addressee || COMPANY.test(addressee.toUpperCase())) return false
  const [theirs, mine] = [nameWords(addressee), nameWords(person)]
  // "TAN SRI" is a title, and Tan is also a family name: it is dropped only as a title's first word.
  const strip = (words: string[]): string[] => words.filter((w, i) => !NOT_NAME.has(w) || (w === 'TAN' && words[i + 1] !== 'SRI'))
  const [a, b] = [strip(theirs), strip(mine)]
  if (a.length < 2 || b.length < 2) return false
  const [joinedA, joinedB] = [a.join(''), b.join('')]
  if (joinedA.length < 6 || joinedB.length < 6) return false
  const inside = (x: string[], y: string[]): boolean => x.every(w => y.includes(w))
  if (inside(a, b) || inside(b, a)) return false
  const sorted = (words: string[]): string => [...words].sort().join('')
  if (joinedA.includes(joinedB) || joinedB.includes(joinedA) || sorted(a) === sorted(b)) return false
  return editsApart(sorted(a), sorted(b), 2) > 2 && editsApart(joinedA, joinedB, 2) > 2
}

export interface LineContext {
  year: number
  /** A child of the person is in the household that year. */
  hasChild: boolean
  /** The person's answer for the line's policy. Undefined until they give one. */
  pays: boolean | undefined
  /** What is left under each relief's limit, going by what is confirmed. */
  room?: Partial<Record<CoverageCode, number>>
  /** Why nothing new may be suggested from this document. A line that has its claim is not affected. */
  blocked: string | null
  /** Why a relief counts for nothing this year, when it is switched off. */
  off: (code: string) => string | null
}

export type Filed =
  | { counts: true, code: string, amountSen: number, reason: string | null, check: string | null, choices: CoverageChoice[] }
  | { counts: false, reason: string, action: LineAction | null, ask: string | null }

const no = (reason: string, action: LineAction | null = null, ask: string | null = null): Filed => ({ counts: false, reason, action, ask })

/** The coverage type a line goes by: what the person said, or else what is printed when the table knows it. */
export function coverageFor(line: Pick<PremiumLine, 'coverageType' | 'said'>): Coverage | null {
  return line.said && line.said !== 'none' ? line.said : line.said === 'none' ? null : coverageOf(line.coverageType)
}

/** What the rules make of a line by itself, whatever claim it has. `unanswered`: what to do while the person has not said whether they pay. */
export function fileLine(line: PremiumLine, context: LineContext, unanswered: 'wait' | 'count' = 'wait'): Filed {
  const { amountSen } = line
  if (amountSen === null) return no('Its amount in ringgit could not be read.')
  if (line.issuedToOther && context.pays === false) return no(PAID_BY_OTHER)
  if (line.issuedToOther && context.pays === undefined && unanswered === 'wait') return no(WAITING)
  if (line.said === 'none') return no('You said this is not cover that counts.', 'sayCovers')
  const coverage = coverageFor(line)
  let filed: Filed
  if (coverage) {
    if (line.insured === 'other') return no('Only cover for you, your spouse or your child counts.')
    const f = fileCoverage({ coverage, amountSen, hasChild: context.hasChild, chosen: line.chosen, room: context.room })
    filed = f.counts ? { ...f, reason: f.choices.length || f.amountSen < amountSen ? f.reason : null } : no(f.reason, 'addChild')
  }
  else if (line.coverageType?.trim()) return no(SAY_COVERS, 'sayCovers')
  else {
    // No coverage type is printed: what the reading made of the line is filed as it always was.
    const f = filePremium(context.year, { kind: line.kind, insured: line.insured, amountSen })
    if (!f.counts) return line.kind === 'other' ? no(SAY_COVERS, 'sayCovers') : no(f.reason, null, f.ask)
    if (line.kind === 'education' && !context.hasChild) return no(NEEDS_CHILD, 'addChild')
    filed = { counts: true, code: f.code, amountSen: f.amountSen, reason: f.amountSen < amountSen ? f.reason : null, check: f.check, choices: [] }
  }
  if (!filed.counts) return filed
  const off = context.off(filed.code)
  return off ? no(off) : filed
}

/** What a suggestion is remembered by, to tell one the person removed from one never made. */
export const offerOf = (filed: { code: string, amountSen: number }): string => `${filed.code}:${filed.amountSen}`

export interface LineClaim { id: string, code: string, amountSen: number, status: 'suggested' | 'confirmed', note: string | null }

/** What settling a line does to its claim. */
export type Settling =
  | { do: 'nothing' }
  | { do: 'suggest', code: string, amountSen: number }
  | { do: 'change', claimId: string, code: string, amountSen: number }
  | { do: 'withdraw', claimId: string }

/** A line as the pages show it, and what settling would do about its claim. A confirmed claim is the person's: it is never changed. */
export function judgeLine(line: PremiumLine, claim: LineClaim | undefined, context: LineContext): { line: JudgedLine, settle: Settling } {
  const base = { id: line.id, label: line.label, policyNo: line.policyNo, amountSen: line.amountSen, said: line.said, type: line.said && line.said !== 'none' ? COVERAGE_NAMES[line.said] : line.coverageType?.trim() || null }
  const shown = (filed: Filed, state: JudgedLine['state'], over: Partial<JudgedLine> = {}): JudgedLine => ({
    ...base, state, claimId: claim?.id ?? null, countsSen: claim?.amountSen ?? null,
    reason: filed.reason, ask: filed.counts ? null : filed.ask, action: filed.counts ? null : filed.action,
    choices: filed.counts ? filed.choices.map(c => ({ ...c, picked: c.code === filed.code })) : [],
    check: filed.counts ? filed.check : null, ...over,
  })
  if (claim?.status === 'confirmed') {
    // What is confirmed stands until the person says they do not pay for the policy.
    const filed = fileLine(line, context, 'count')
    if (!filed.counts) return { line: shown(filed, 'wrong', { action: 'removeClaim' }), settle: { do: 'nothing' } }
    const ways = filed.choices.length ? filed.choices : [filed]
    const way = ways.find(w => w.code === claim.code)
    const wrong = !way ? 'The rules put this under another relief than the one confirmed.' : claim.amountSen > way.amountSen ? `Only ${ringgit(way.amountSen)} of this counts under the relief confirmed, not ${ringgit(claim.amountSen)}.` : null
    if (wrong) return { line: shown(filed, 'wrong', { reason: wrong, action: 'removeClaim', choices: [], check: null }), settle: { do: 'nothing' } }
    return { line: shown(filed, 'confirmed', { reason: null, choices: [], check: null }), settle: { do: 'nothing' } }
  }
  const filed = fileLine(line, context)
  if (claim) {
    if (!filed.counts) return { line: shown(filed, 'notCounted'), settle: { do: 'withdraw', claimId: claim.id } }
    const same = claim.code === filed.code && claim.amountSen === filed.amountSen
    return { line: shown(filed, 'suggested'), settle: same ? { do: 'nothing' } : { do: 'change', claimId: claim.id, code: filed.code, amountSen: filed.amountSen } }
  }
  if (!filed.counts) return { line: shown(filed, 'notCounted'), settle: { do: 'nothing' } }
  if (context.blocked) return { line: shown(no(context.blocked), 'notCounted'), settle: { do: 'nothing' } }
  if (line.offered === offerOf(filed)) return { line: shown(no('You removed this suggestion.', 'suggestAgain'), 'notCounted'), settle: { do: 'nothing' } }
  return { line: shown(no('Not suggested yet.', 'suggestAgain'), 'notCounted'), settle: { do: 'suggest', code: filed.code, amountSen: filed.amountSen } }
}

/**
 * Gives each line without a claim the claim of its document that it made, going by the amount: the whole premium, or the 60% of it.
 * A statement read before lines were kept has only its claims, and one put back from the bin lost the tie to its line.
 */
export function attachClaims<L extends Pick<PremiumLine, 'id' | 'label' | 'amountSen' | 'claimId'>>(lines: readonly L[], claims: readonly LineClaim[]): Map<string, LineClaim> {
  const byLine = new Map<string, LineClaim>()
  const free = new Set(claims)
  for (const line of lines) {
    const own = claims.find(c => c.id === line.claimId)
    if (own) { byLine.set(line.id, own); free.delete(own) }
  }
  const fits = (line: L, c: LineClaim): boolean => line.amountSen !== null && (c.amountSen === line.amountSen || c.amountSen === Math.round(line.amountSen * 3 / 5))
  const sameLabel = (line: L, c: LineClaim): boolean => c.note?.trim().toLowerCase() === line.label.trim().toLowerCase()
  for (const byLabel of [true, false]) {
    for (const line of lines) {
      if (byLine.has(line.id)) continue
      const match = [...free].find(c => fits(line, c) && (!byLabel || sameLabel(line, c)))
      if (match) { byLine.set(line.id, match); free.delete(match) }
    }
  }
  return byLine
}
