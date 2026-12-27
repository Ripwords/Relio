import type { Assessment, ReliefResult } from '@relio/tax-engine'
import type { Claimant } from '@relio/tax-rules'
import { gatherIssuers, groupSuggestions, type Bills, type Repeat } from './suggestion-groups'

/** A confirmed claim as the list of a year shows it. */
export interface ListedClaim {
  id: string
  code: string
  name: string
  amountSen: number
  /** Who its first document is from. */
  issuer: string | null
  /** The date on its first document. */
  date: string | null
  claimant: Claimant | null
  childId: string | null
  /** Who it was for, by name, when that is not the person. */
  who: string | null
  note: string | null
  /** Why it does not count, as a sentence. Null when it counts. */
  notCounted: string | null
  noDocument: boolean
  /** Its document that looks like another one kept twice. */
  duplicate: string | null
}

export type ClaimShow = 'all' | 'look' | 'notCounted' | 'noDocument'
export type ClaimSort = 'amount' | 'date' | 'issuer'
export interface ClaimFilter { q: string, who: string | null, show: ClaimShow }
export const claimShows: readonly ClaimShow[] = ['all', 'look', 'notCounted', 'noDocument']
export const claimSorts: readonly ClaimSort[] = ['amount', 'date', 'issuer']

/** Who a claim was for, as the filter names them: a child by id, anyone else by what they are to the person. */
export const whoKey = (claim: Pick<ListedClaim, 'claimant' | 'childId'>): string => claim.childId ?? claim.claimant ?? 'self'

const shown: Record<ClaimShow, (claim: ListedClaim) => boolean> = {
  all: () => true,
  look: c => c.notCounted !== null || c.duplicate !== null,
  notCounted: c => c.notCounted !== null,
  noDocument: c => c.noDocument,
}

/** How many claims each choice of the status filter would list. */
export const showCounts = (rows: readonly ListedClaim[]): Record<ClaimShow, number> => ({
  all: rows.length, look: rows.filter(shown.look).length, notCounted: rows.filter(shown.notCounted).length, noDocument: rows.filter(shown.noDocument).length,
})

/** A number someone typed finds the amounts in that many ringgit, or that start with those cents. Never a part of a larger amount. */
function isAmount(word: string, amountSen: number): boolean {
  const figure = (amountSen / 100).toFixed(2)
  return figure.startsWith(word) && (word.includes('.') || figure[word.length] === '.')
}

/** Every word typed has to be in the issuer, the relief, who it was for or the note, or be the amount. */
export function matchesClaim(claim: ListedClaim, { q, who, show }: ClaimFilter): boolean {
  if (!shown[show](claim) || (who !== null && whoKey(claim) !== who)) return false
  const text = [claim.issuer, claim.name, claim.who, claim.note].filter(Boolean).join(' ').toLowerCase()
  return q.toLowerCase().split(/\s+/).filter(word => word && word !== 'rm').every((word) => {
    const number = word.replace(/^rm/, '').replaceAll(',', '')
    return text.includes(word) || (/^\d+(\.\d{0,2})?$/.test(number) && isAmount(number, claim.amountSen))
  })
}

/** One line of a relief's list: a single claim, equal bills folded into one, or an issuer's bills at different prices. */
export interface ClaimSet {
  rows: ListedClaim[]
  repeat: Repeat | null
  bills: Bills | null
  issuer: string | null
  totalSen: number
  /** The newest date among its claims. */
  latest: string | null
}

const byDate = (a: ListedClaim, b: ListedClaim): number => a.date === b.date ? 0 : a.date === null ? 1 : b.date === null ? -1 : a.date < b.date ? -1 : 1

/**
 * The claims of one relief as lines. Equal bills of an issuer fold into one line, for the same person and in the same state.
 * A possible duplicate always stands alone, and a claim that does not count is never put under an issuer, so neither is hidden.
 */
export function claimSets(rows: readonly ListedClaim[], sort: ClaimSort): ClaimSet[] {
  const folded = groupSuggestions(rows, c => c.duplicate ? null : {
    id: c.id, year: 0, code: c.code, issuer: c.issuer, amountSen: c.amountSen, claimant: c.claimant, childId: c.childId,
    hold: null, reasons: [c.notCounted ?? '', c.noDocument ? 'noDocument' : ''],
  })
  const sets = gatherIssuers(folded, c => c.duplicate || c.notCounted ? null : c).map((g): ClaimSet => {
    const list = [...g.rows].sort(byDate)
    return {
      rows: list, repeat: g.repeat, bills: g.bills ?? null, issuer: list[0]?.issuer ?? null,
      totalSen: list.reduce((n, c) => n + c.amountSen, 0), latest: list.reduce<string | null>((d, c) => c.date && (!d || c.date > d) ? c.date : d, null),
    }
  })
  const last = <T>(a: T | null, b: T | null, order: (a: T, b: T) => number): number => a === null ? (b === null ? 0 : 1) : b === null ? -1 : order(a, b)
  const orders: Record<ClaimSort, (a: ClaimSet, b: ClaimSet) => number> = {
    amount: (a, b) => b.totalSen - a.totalSen,
    date: (a, b) => last(a.latest, b.latest, (x, y) => x < y ? 1 : x > y ? -1 : 0) || b.totalSen - a.totalSen,
    issuer: (a, b) => last(a.issuer, b.issuer, (x, y) => x.localeCompare(y, 'en', { sensitivity: 'base' })) || b.totalSen - a.totalSen,
  }
  return sets.sort(orders[sort])
}

type Limits = Pick<ReliefResult, 'code' | 'capSen' | 'allowedSen'> & { children: Limits[] }
/** What the estimate already worked out, which every figure here is taken from. */
export type ClaimTotals = { reliefs: Limits[], donations: Assessment['donations'], rebates: Pick<Assessment['rebates'], 'zakatSen' | 'levySen'> }

export interface ClaimCategory {
  code: string
  name: string
  /** Claims listed now, and all there are under this relief. */
  count: number
  of: number
  /** Of the whole relief, whatever is listed. */
  claimedSen: number
  countedSen: number
  capSen: number | null
  /** Claimed and allowed, and still left out: it is over the relief's limit, or more than the tax it is taken off. */
  overSen: number
  beyond: 'limit' | 'tax' | null
  /** In claims that do not count at all. Each says why. */
  refusedSen: number
  sets: ClaimSet[]
}
export interface ClaimSummary { count: number, of: number, claimedSen: number, /** Null while only some claims are listed. */ countedSen: number | null }

const sum = (rows: readonly ListedClaim[]): number => rows.reduce((n, c) => n + c.amountSen, 0)

/**
 * Claims under their reliefs, the relief that counts for the most first. `all` is every confirmed claim of the year and `listed` those the filters leave.
 * Nothing is worked out again: what counts is what the estimate allowed, never more than the claims here add up to.
 */
export function claimCategories(all: readonly ListedClaim[], listed: readonly ListedClaim[], totals: ClaimTotals, sort: ClaimSort): { categories: ClaimCategory[], summary: ClaimSummary } {
  const tops = new Map<string, Limits>()
  const reliefs = new Map<string, Limits>()
  const walk = (relief: Limits, top: Limits): void => {
    reliefs.set(relief.code, relief)
    tops.set(relief.code, top)
    relief.children.forEach(child => walk(child, top))
  }
  totals.reliefs.forEach(r => walk(r, r))
  const byCode = new Map<string, ListedClaim[]>()
  for (const c of all) byCode.set(c.code, [...byCode.get(c.code) ?? [], c])
  const eligible = (code: string): number => sum((byCode.get(code) ?? []).filter(c => c.notCounted === null))
  const giftSen = Math.min(eligible('GIFT_GOVERNMENT'), totals.donations.allowedSen)
  const others: Record<string, { sen: number, beyond: 'limit' | 'tax' }> = {
    GIFT_GOVERNMENT: { sen: giftSen, beyond: 'limit' },
    DONATION_APPROVED: { sen: totals.donations.allowedSen - giftSen, beyond: 'limit' },
    ZAKAT: { sen: totals.rebates.zakatSen, beyond: 'tax' },
    TRAVEL_LEVY: { sen: totals.rebates.levySen, beyond: 'tax' },
  }

  const categories = [...byCode].map(([code, claims]): ClaimCategory => {
    const relief = reliefs.get(code)
    const other = others[code]
    const eligibleSen = eligible(code)
    const countedSen = Math.max(0, Math.min(eligibleSen, relief ? relief.allowedSen : other?.sen ?? 0))
    const here = listed.filter(c => c.code === code)
    const overSen = eligibleSen - countedSen
    return {
      code, name: claims[0]?.name ?? code, count: here.length, of: claims.length, claimedSen: sum(claims), countedSen,
      capSen: relief?.capSen || null, overSen, beyond: overSen > 0 ? other?.beyond ?? 'limit' : null, refusedSen: sum(claims) - eligibleSen, sets: claimSets(here, sort),
    }
  }).sort((a, b) => b.countedSen - a.countedSen || b.claimedSen - a.claimedSen || a.name.localeCompare(b.name))

  // Reliefs under one heading share its limit, so together they never count for more than it allowed.
  const underTop = new Map<Limits, number>()
  let countedSen = 0
  for (const c of categories) {
    const top = tops.get(c.code)
    if (top) underTop.set(top, (underTop.get(top) ?? 0) + c.countedSen)
    else countedSen += c.countedSen
  }
  for (const [top, sen] of underTop) countedSen += Math.min(top.allowedSen, sen)
  return {
    categories: categories.filter(c => c.count),
    summary: { count: listed.length, of: all.length, claimedSen: sum(listed), countedSen: listed.length === all.length ? countedSen : null },
  }
}
