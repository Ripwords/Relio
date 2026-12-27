import type { JudgedClaim, YearView } from '~~/server/services/year'
import type { ClaimCategory, ClaimPart, ClaimShow, ClaimSort, ClaimSummary, ListedClaim } from '~~/shared/claim-list'
import { claimantLabels } from './labels'
import { plural, rm } from './format'

/** A claim that waits for an answer is not wrong, so it is said without the warning colour. */
export const NEEDS_ANSWER = 'Not counted until a question is answered.'

type Judging = Pick<YearView, 'off' | 'confirmed' | 'year'>

/** Why a confirmed claim does not count, as one sentence. Null when it counts. */
export function whyNotCounted(claim: JudgedClaim, view: Judging): string | null {
  const result = view.confirmed.claims.find(c => c.id === claim.id)?.status
  if (view.off.includes(claim.code)) return 'Not counted. You switched this relief off.'
  if (claim.claimantProblem) return `Not counted. ${claim.claimantProblem}`
  if (claim.unmet) return `Not counted. It counts only if ${claim.unmet}.`
  if (result === 'notInThisYear') return `Not counted. This relief does not exist in ${view.year}.`
  if (result === 'needsInfo') return NEEDS_ANSWER
  return result === 'ineligible' ? 'Not counted.' : null
}

/** Who a claim was for, when that is not the person: the child by name, anyone else by what they are. */
export function claimWho(claim: Pick<JudgedClaim, 'claimant' | 'childId'>, children: YearView['children']): string | null {
  if (claim.childId) return children.find(c => c.id === claim.childId)?.name ?? claimantLabels.child
  return claim.claimant && claim.claimant !== 'self' ? claimantLabels[claim.claimant] : null
}

/** The confirmed claims of a year, as its list shows, groups and searches them. */
export function listedClaims(view: Judging & Pick<YearView, 'claims' | 'children'>): ListedClaim[] {
  return view.claims.filter(c => c.status === 'confirmed').map(c => ({
    id: c.id, code: c.code, name: c.name, amountSen: c.amountSen, issuer: c.vendors.join(', ') || null, date: c.documentDate,
    claimant: c.claimant, childId: c.childId, who: claimWho(c, view.children), note: c.note,
    notCounted: whyNotCounted(c, view), noDocument: !c.documentIds.length, duplicate: c.keptTwice,
  }))
}

export const claimShowLabels: Record<ClaimShow, string> = { all: 'All', look: 'Needs a look', notCounted: 'Not counted', noDocument: 'No document' }
export const claimSortLabels: Record<ClaimSort, string> = { amount: 'Largest first', date: 'Newest first', issuer: 'Issuer A to Z' }

/** The one line above the list. With a filter on, it counts what is listed and leaves out what counts, which is a figure of the whole year. */
export function claimsLine({ count, of, claimedSen, countedSen }: ClaimSummary): string {
  if (countedSen === null) return `${count} of ${plural(of, 'claim')} · ${rm(claimedSen)}`
  return `${plural(count, 'claim')} · ${rm(claimedSen)} claimed · ${countedSen === claimedSen ? 'all of it counts' : `${rm(countedSen)} counts`}`
}

/** What a relief leaves out, under its bar. Null when all of it counts. */
export function leftOutLine({ overSen, beyond, refusedSen }: Pick<ClaimCategory, 'overSen' | 'beyond' | 'refusedSen'>): string | null {
  const over = overSen > 0 ? beyond === 'tax' ? `${rm(overSen)} is more than your tax, so it does not count` : `${rm(overSen)} over the limit does not count` : null
  const refused = refusedSen > 0 ? `${rm(refusedSen)} not counted` : null
  return [over, refused].filter(Boolean).join(' · ') || null
}

/** Under a relief's bar: what it leaves out, and what else uses its limit with no claim in the list, such as what is taken from pay. */
export function categoryLine(category: Pick<ClaimCategory, 'overSen' | 'beyond' | 'refusedSen' | 'elsewhereSen'>): string | null {
  const elsewhere = category.elsewhereSen > 0 ? `${rm(category.elsewhereSen)} more counts here without a claim` : null
  return [leftOutLine(category), elsewhere].filter(Boolean).join(' · ') || null
}

/** Under the bar of a part with a limit of its own: what it leaves out, or else the room it still has, which is never the room of the whole relief. */
export function partLine(part: Pick<ClaimPart, 'overSen' | 'beyond' | 'refusedSen' | 'leftSen'>): string | null {
  return leftOutLine(part) ?? (part.leftSen === null ? null : part.leftSen > 0 ? `${rm(part.leftSen)} left` : 'Used in full')
}

/** The parts with a limit of their own that nothing is claimed under, named so the room in the relief is not read as open to any one of them. */
export const unusedLine = (unused: readonly { name: string, capSen: number }[], more = false): string =>
  `${plural(unused.length, more ? 'more limit' : 'limit')} inside: ${unused.map(u => `${u.name}, up to ${rm(u.capSen)}`).join(' · ')}`
