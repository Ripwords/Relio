import type { Claimant } from '@relio/tax-rules'
import { blockedClaimant, saysWho } from './claimants'
import { issuerKey } from './issuer'

/** A suggested claim, as far as sorting it needs to know. */
export interface Suggestion {
  id: string
  code: string
  amountSen: number
  claimant: Claimant | null
  childId: string | null
  claimantProblem?: string | null
  /** Its document that may be kept twice. */
  keptTwice: string | null
  documentIds: readonly string[]
  /** Who its documents are from, as printed. */
  vendors: readonly string[]
  /** Why it would count for nothing even once confirmed. */
  refused?: 'ineligible' | 'notInThisYear' | null
}

/** One confirmed claim of this person, this year or earlier, with the key of an issuer one of its documents is from, and who it was for. */
export interface UsualAmount {
  issuer: string, code: string, amountSen: number, claimant: Claimant | null, childId: string | null
  /** Every answer that was possible when who it was for was answered. */
  among: readonly string[] | null
}

/**
 * Who this person's confirmed claims from these issuers under this relief were for, when every one agrees. A repeat bill then needs
 * no answer: it is taken for the same person, and saved with the press that confirms it. Null when there are none or they differ.
 * `possible`: every answer the new claim can have. Only claims answered when all of those were possible are gone by: an answer from
 * before a marriage or a child says nothing about them, so the first bill after is asked about, and the ones after it follow that answer.
 * An answer that is no longer possible, such as a spouse after a divorce, says nothing either.
 */
export function usualWho(usual: readonly UsualAmount[], vendors: readonly string[], code: string, possible: readonly string[]): { claimant: Claimant, childId: string | null } | null {
  const issuers = new Set(vendors.flatMap(v => issuerKey(v) ?? []))
  const [first, ...rest] = usual.filter(u => u.code === code && issuers.has(u.issuer) && saysWho(u, possible))
  if (!first?.claimant || rest.some(u => u.claimant !== first.claimant || u.childId !== first.childId)) return null
  return { claimant: first.claimant, childId: first.childId }
}

export interface Known {
  usual: readonly UsualAmount[]
  /** Codes of the reliefs switched off. */
  off: readonly string[]
  /** Codes of the reliefs with nothing left under their limit. */
  full: readonly string[]
}

/** What keeps a claim from being ticked: the server refuses to confirm it until this is settled. */
export type Hold = 'duplicate' | 'nobody' | 'who'

export interface Sorted {
  id: string
  group: 'right' | 'check'
  /** Why it is in its group, each in a few words, what holds it back first. */
  reasons: string[]
  hold: Hold | null
  /** Ticked to begin with. Nothing is confirmed without the press. */
  ticked: boolean
  /** Its relief is at its limit, so confirming it lowers no tax. */
  full: boolean
}

/** An answer a claim can have to who it was for. */
export interface WhoAnswer { claimant: Claimant, childId: string | null, name: string | null }
/** `document`: the one to look at before confirming, which is the copy to settle when it may be kept twice. Null when it has none. */
export type Suggested = Sorted & {
  answers: WhoAnswer[]
  document: string | null
  /** A single receipt whose issuer and date can identify a repeat, including in chat. */
  bill: (Pick<Suggestion, 'claimant' | 'childId'> & { issuer: string, date: string | null, childName: string | null }) | null
}

const AT_LIMIT = 'Relief at its limit'

function holdOf(claim: Suggestion, off: boolean): Hold | null {
  if (claim.keptTwice) return 'duplicate'
  if (blockedClaimant(claim.claimantProblem)) return off ? null : 'nobody'
  return claim.claimantProblem || claim.claimant === null || (claim.claimant === 'child' && !claim.childId) ? 'who' : null
}

/**
 * Whether a suggested claim looks right, going by what this person has confirmed before, and why.
 * It looks right when one of its issuers has a confirmed claim under the same relief, and its amount is no lower than the lowest
 * and no higher than the highest of those: a fixed bill repeats one amount, a varying one stays in its range, and anything outside
 * what was seen is worth a look. Nothing may hold it back, and it must be able to count.
 * A relief at its limit moves nothing: confirming such a claim is harmless and keeps the record, so it is only said.
 */
export function sortSuggestion(claim: Suggestion, known: Known): Sorted {
  const off = known.off.includes(claim.code)
  const full = !off && known.full.includes(claim.code)
  const hold = holdOf(claim, off)
  const check: string[] = []
  if (hold === 'duplicate') check.push('Possible duplicate')
  else if (hold === 'nobody') check.push('Nobody it could be for')
  else if (hold === 'who') check.push('Needs who it was for')
  if (off) check.push('Relief switched off')
  else if (claim.refused === 'notInThisYear') check.push('No such relief this year')
  // Whether it counts depends on the answer, so that is asked first.
  else if (claim.refused === 'ineligible' && !hold) check.push('Would not count')

  const issuers = new Set(claim.vendors.flatMap(v => issuerKey(v) ?? []))
  const from = known.usual.filter(u => issuers.has(u.issuer))
  const amounts = from.filter(u => u.code === claim.code).map(u => u.amountSen)
  // The copy is settled first, and a claim nobody could have is not about its bill.
  const bill = hold === 'duplicate' || hold === 'nobody' ? null
    : !claim.documentIds.length ? 'No document'
        : !issuers.size ? 'Issuer unknown'
            : !from.length ? 'New issuer'
                : !amounts.length ? 'New relief for this issuer'
                    : claim.amountSen < Math.min(...amounts) || claim.amountSen > Math.max(...amounts) ? 'Amount differs from usual' : null
  if (bill) check.push(bill)

  const right = !check.length
  const reasons = right ? [amounts.includes(claim.amountSen) ? 'Same issuer, same amount' : 'Same issuer, usual amount'] : check
  return { id: claim.id, group: right ? 'right' : 'check', reasons: full ? [...reasons, AT_LIMIT] : reasons, hold, ticked: right, full }
}

/** What looks right first, then what to check, each in the order given. */
export function sortSuggestions(claims: readonly Suggestion[], known: Known): Sorted[] {
  const sorted = claims.map(c => sortSuggestion(c, known))
  return [...sorted.filter(s => s.group === 'right'), ...sorted.filter(s => s.group === 'check')]
}

export const suggestionsHeading = (count: number): string => `${count} ${count === 1 ? 'suggestion' : 'suggestions'} · not counted yet`
