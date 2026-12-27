import type { Claimant } from '@relio/tax-rules'
import type { RecordRole } from './records'

/** Insurance is filed by what each premium buys, so nothing picks these reliefs for a whole document. */
export const BY_PREMIUM: readonly string[] = ['LIFE_INSURANCE', 'INSURANCE_EDU_MEDICAL']

/** A confirmed claim, with the key of an issuer one of its documents is from. */
export interface PastClaim {
  issuer: string
  year: number
  code: string
  claimant: Claimant | null
  childId: string | null
  /** Every answer that was possible when who it was for was answered. */
  among: readonly string[] | null
}

/** What every bill from an issuer has been claimed as: one relief, for one person. */
export type IssuerHabit = Pick<PastClaim, 'issuer' | 'code' | 'claimant' | 'childId'>

/**
 * The issuers whose confirmed claims all say the same thing, in the order first seen.
 * This year's claims decide. Last year's are looked at only when this year has none.
 * An issuer claimed under two reliefs, or for two people, has no habit to follow, and neither has one whose relief cannot be claimed in `year`.
 * `saysWho`: whether a claim's answer says anything about a bill claimed now. Who the bills were for is learned from those alone.
 * With none, the relief is still known and the person is asked who: `claimant` is null.
 */
export function habitsOf(past: readonly PastClaim[], year: number, claimable: readonly string[], saysWho: (claim: PastClaim) => boolean = () => true): IssuerHabit[] {
  const habits: IssuerHabit[] = []
  for (const issuer of new Set(past.map(p => p.issuer))) {
    const own = past.filter(p => p.issuer === issuer)
    const now = own.filter(p => p.year === year)
    const from = now.length ? now : own.filter(p => p.year === year - 1)
    const [first] = from
    if (!first || from.some(p => p.code !== first.code)) continue
    if (BY_PREMIUM.includes(first.code) || !claimable.includes(first.code)) continue
    const [who, ...rest] = from.filter(saysWho)
    if (rest.some(p => p.claimant !== who?.claimant || p.childId !== who?.childId)) continue
    habits.push({ issuer, code: first.code, claimant: who?.claimant ?? null, childId: who?.childId ?? null })
  }
  return habits
}

interface Receipt {
  id: string
  role: RecordRole
  issuer: { key: string, name: string } | null
  totalSen: number | null
  duplicateOf: readonly string[]
  /** The year it is filed under. */
  year: number
  documentDate: string | null
}

/**
 * The year a receipt is dated in, when that is not the year it is filed under: `none` when it has no date.
 * Null when the two agree, which is the only time one press may claim it. A reading suggests a claim by the same rule.
 */
export function datedElsewhere({ year, documentDate }: Pick<Receipt, 'year' | 'documentDate'>): number | 'none' | null {
  if (documentDate === null) return 'none'
  const dated = Number(documentDate.slice(0, 4))
  return dated === year ? null : dated
}

/** A receipt no relief uses yet. One that may be kept twice has that settled first. */
export const waitsForRelief = ({ role, duplicateOf }: Pick<Receipt, 'role' | 'duplicateOf'>): boolean => role === 'unusedReceipt' && !duplicateOf.length

/** The habit of the issuer of a receipt that waits for a relief. Null when it has none to follow. */
export function habitFor<H extends IssuerHabit>(item: Pick<Receipt, 'role' | 'issuer' | 'duplicateOf'>, habits: readonly H[]): H | null {
  if (!item.issuer || !waitsForRelief(item)) return null
  return habits.find(h => h.issuer === item.issuer?.key) ?? null
}

export interface RepeatOffer<H extends IssuerHabit = IssuerHabit> {
  issuer: { key: string, name: string }
  habit: H
  /** The receipts one press would claim: those with a total, dated in the year they are filed under. */
  documentIds: string[]
  totalSen: number
  /** Waiting receipts from the same issuer with no total, which cannot be claimed until they have one. */
  noTotal: number
  /** Waiting receipts from the same issuer dated in another year than the one they are filed under. They are not this year's to claim. */
  otherYear: number
  /** Waiting receipts from the same issuer with no date, which cannot be said to be this year's. */
  noDate: number
}

/**
 * The one group of repeat bills to offer: the issuer with the most receipts waiting, then the most money.
 * Null when no issuer with a habit has a receipt waiting that one press could claim.
 */
export function repeatOffer<H extends IssuerHabit>(items: readonly Receipt[], habits: readonly H[]): RepeatOffer<H> | null {
  const offers = new Map<string, RepeatOffer<H>>()
  for (const item of items) {
    const habit = habitFor(item, habits)
    // One press cannot ask who the bills were for.
    if (!habit || !item.issuer || !habit.claimant || (habit.claimant === 'child' && !habit.childId)) continue
    const offer = offers.get(habit.issuer) ?? { issuer: item.issuer, habit, documentIds: [], totalSen: 0, noTotal: 0, otherYear: 0, noDate: 0 }
    offers.set(habit.issuer, offer)
    const elsewhere = datedElsewhere(item)
    if (elsewhere === 'none') offer.noDate++
    else if (elsewhere !== null) offer.otherYear++
    else if (!item.totalSen || item.totalSen <= 0) offer.noTotal++
    else {
      offer.documentIds.push(item.id)
      offer.totalSen += item.totalSen
    }
  }
  const [best] = [...offers.values()].filter(o => o.documentIds.length)
    .sort((a, b) => b.documentIds.length - a.documentIds.length || b.totalSen - a.totalSen || a.issuer.name.localeCompare(b.issuer.name))
  return best ?? null
}

interface Room { code: string, status: 'eligible' | 'needsInfo' | 'notEligible', capSen: number | null, leftSen: number, children: readonly Room[] }

/** Whether a relief has a limit, on itself or on a group it is in, with nothing left under it. More claimed there lowers no tax. */
export function reliefFull(reliefs: readonly Room[], code: string, limited = false): boolean {
  for (const relief of reliefs) {
    const capped = limited || relief.capSen !== null
    if (relief.code === code) return capped && relief.status === 'eligible' && relief.leftSen <= 0
    if (reliefFull(relief.children, code, capped)) return true
  }
  return false
}
