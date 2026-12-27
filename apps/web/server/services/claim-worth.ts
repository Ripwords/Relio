import { DONATION_APPROVED, GIFT_GOVERNMENT, TRAVEL_LEVY, ZAKAT, offCodes } from '@relio/tax-rules'
import { assess, type Assessment, type Claim } from '@relio/tax-engine'
import type { Db } from '../../db/client'
import type { ClaimWorth } from '../../shared/chat'
import { rulesOrRefuse } from './rules'
import { engineClaim, isFromPay, prepare, whyRefused, type Prepared } from './year'

const REBATES = [ZAKAT, TRAVEL_LEVY]
const LIMITED_BY_INCOME = [DONATION_APPROVED, GIFT_GOVERNMENT]
const countedIn = (a: Assessment): number => a.reliefSen + a.donations.allowedSen

/**
 * What confirming each waiting claim would change. Each card is worked out from what counts now,
 * one claim after another, so the savings on a card add up to what confirming all of it saves.
 */
export async function worthOf(db: Db, personId: string, year: number, cards: string[][], prepared?: Prepared): Promise<Map<string, ClaimWorth>> {
  const rules = await rulesOrRefuse(db, year)
  const { input, claims } = prepared ?? await prepare(db, personId, year)
  const off = offCodes(rules)
  const now = assess(rules, input)
  const worth = new Map<string, ClaimWorth>()
  for (const card of cards) {
    let counted = input.claims
    let taxSen = now.taxSen
    for (const id of card) {
      const claim = claims.find(c => c.id === id && c.status === 'suggested')
      if (!claim) continue
      const added = engineClaim(claim)
      // A confirmed claim stands in for the figure taken from pay.
      const without = (list: Claim[]): Claim[] => list.filter(c => !isFromPay(c, claim.code))
      const withClaims = (list: Claim[]): Assessment => assess(rules, { ...input, claims: list })
      const after = withClaims([...without(counted), added])
      const status = after.claims.find(c => c.id === id)?.status
      if (status === 'needsInfo') continue
      const refused = off.has(claim.code)
        ? 'You switched this relief off.'
        : status === 'ineligible' ? claim.claimantProblem ?? `It counts only if ${whyRefused(rules, input, claim)}.` : status === 'notInThisYear' ? `This relief does not exist in ${year}.` : null
      const measured = !refused && !REBATES.includes(claim.code) && !(LIMITED_BY_INCOME.includes(claim.code) && now.incomeSen === 0)
      const countsOn = (list: Claim[]): number => countedIn(withClaims([...without(list), added])) - countedIn(withClaims(without(list)))
      worth.set(id, {
        savesSen: refused ? 0 : taxSen - after.taxSen,
        countsSen: measured ? countsOn(counted) : null,
        aloneSen: measured ? countsOn(input.claims) : null,
        refused,
      })
      if (refused) continue
      counted = [...without(counted), added]
      taxSen = after.taxSen
    }
  }
  return worth
}
