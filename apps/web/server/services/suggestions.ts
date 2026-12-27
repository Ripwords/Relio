import { findRelief, offCodes, type RuleSet } from '@relio/tax-rules'
import { assess, type Assessment } from '@relio/tax-engine'
import { and, eq, isNull, lte } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { claims, documentLinks, documents } from '../../db/schema'
import { claimantsFor, type ClaimHousehold } from '../../shared/claimants'
import { issuerKey } from '../../shared/issuer'
import { reliefFull } from '../../shared/repeat-bills'
import { sortSuggestions, type Suggested, type UsualAmount, type WhoAnswer } from '../../shared/suggestions'
import { claimantsIn } from './claims'
import type { Tx } from './common'
import { keptTwice } from './documents'
import { rulesOrRefuse } from './rules'
import { prepare, type ClaimInYear, type Prepared } from './year'

/** What a person has confirmed with a document from each issuer, in this year and the ones before it. A suggestion is no pattern, and a receipt in the bin proves nothing. */
export async function usualAmounts(db: Tx, personId: string, year: number): Promise<UsualAmount[]> {
  const rows = await db.select({ id: claims.id, code: claims.code, amountSen: claims.amountSen, vendor: documents.vendor })
    .from(claims).innerJoin(documentLinks, eq(documentLinks.claimId, claims.id))
    .innerJoin(documents, and(eq(documents.id, documentLinks.documentId), isNull(documents.binnedAt)))
    .where(and(eq(claims.personId, personId), eq(claims.status, 'confirmed'), lte(claims.year, year)))
  const seen = new Set<string>()
  return rows.flatMap(({ id, code, amountSen, vendor }) => {
    const issuer = issuerKey(vendor)
    // Two documents from one issuer on one claim are still one amount.
    if (!issuer || seen.has(`${id}|${issuer}`)) return []
    seen.add(`${id}|${issuer}`)
    return [{ issuer, code, amountSen }]
  })
}

interface Judged {
  rules: RuleSet
  claims: (ClaimInYear & { keptTwice: string | null })[]
  household: ClaimHousehold
  confirmed: Assessment
  possible: Assessment
  usual: UsualAmount[]
}

/** The answers a claim can have to who it was for, each child by name. */
function answersFor(rules: RuleSet, code: string, household: ClaimHousehold): WhoAnswer[] {
  return claimantsFor(claimantsIn(findRelief(rules, code)?.eligibility), household).options.flatMap((claimant): WhoAnswer[] =>
    claimant === 'child' ? household.children.map(c => ({ claimant, childId: c.id, name: c.name })) : [{ claimant, childId: null, name: null }])
}

/** The suggested claims of a year, sorted into what looks right and what to check, by the records alone. */
export function sortWaiting({ rules, claims: all, household, confirmed, possible, usual }: Judged): Suggested[] {
  const waiting = all.filter(c => c.status === 'suggested')
  const codes = [...new Set(waiting.map(c => c.code))]
  const sorted = sortSuggestions(waiting.map((c) => {
    const status = possible.claims.find(x => x.id === c.id)?.status
    return { ...c, refused: status === 'ineligible' || status === 'notInThisYear' ? status : null }
  }), { usual, off: [...offCodes(rules)], full: codes.filter(code => reliefFull(confirmed.reliefs, code)) })
  return sorted.map((s) => {
    const claim = waiting.find(c => c.id === s.id)
    return { ...s, answers: s.hold === 'who' && claim ? answersFor(rules, claim.code, household) : [], document: claim?.keptTwice ?? claim?.documentIds[0] ?? null }
  })
}

/** The same sorting for a year nothing else is being worked out for. */
export async function suggestionsIn(db: Db, personId: string, year: number, prepared?: Prepared): Promise<Suggested[]> {
  const rules = await rulesOrRefuse(db, year)
  const { input, withSuggested, claims: own, household } = prepared ?? await prepare(db, personId, year)
  const waiting = own.filter(c => c.status === 'suggested')
  if (!waiting.length) return []
  const twice = await keptTwice(db, personId, waiting.flatMap(c => c.documentIds))
  return sortWaiting({
    rules, household, confirmed: assess(rules, input), possible: assess(rules, withSuggested), usual: await usualAmounts(db, personId, year),
    claims: waiting.map(c => ({ ...c, keptTwice: c.documentIds.find(id => twice.has(id)) ?? null })),
  })
}
