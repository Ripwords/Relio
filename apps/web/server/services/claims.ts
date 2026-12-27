import { findRelief, otherClaimCodes, type Claimant, type Predicate } from '@relio/tax-rules'
import { and, asc, eq, isNull } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { claims, documentLinks, documents, people } from '../../db/schema'
import { claimHousehold, resolveClaimant } from '../../shared/claimants'
import { found, refuse, type Tx } from './common'
import { keptTwice, linkToClaim } from './documents'
import { childrenIn, getTaxpayer, personYear } from './people'
import { offReason, rulesIn, rulesOrRefuse } from './rules'

export type ClaimRow = typeof claims.$inferSelect

export interface NewClaim {
  personId: string
  year: number
  code: string
  amountSen: number
  claimant: Claimant | null
  childId?: string | null
  note?: string | null
  status: ClaimRow['status']
  /** Receipts already uploaded for it. */
  documentIds?: string[]
}

/** `switchedOff` lets through a relief the person has switched off: only for putting back a claim that was there before. */
export interface ClaimCheck { switchedOff?: boolean }

export async function checkClaimable(db: Tx, year: number, code: string, allow: ClaimCheck = {}): Promise<void> {
  const rules = await rulesOrRefuse(db, year)
  if (otherClaimCodes.some(c => c === code)) return
  const relief = findRelief(rules, code)
  if (!relief) throw refuse(`This relief does not exist in ${year}.`)
  if (relief.automatic) throw refuse('This relief is given automatically. There is nothing to claim.')
  if (relief.claimable === false) throw refuse('Choose one of the items inside this relief.')
  if (allow.switchedOff) return
  const off = offReason(rules, code)
  if (off) throw refuse(off)
}

/** Who a relief can be for. Null when the rules do not ask, which means the taxpayer. */
export function claimantsIn(rule: Predicate | undefined): Claimant[] | null {
  if (!rule) return null
  if (rule.op === 'claimant') return rule.in
  if (rule.op === 'all') return rule.of.map(claimantsIn).find(c => c !== null) ?? null
  return null
}

export async function householdForClaims(db: Tx, personId: string, year: number) {
  const { spouseId } = await getTaxpayer(db, personId)
  const { maritalStatus } = await personYear(db, personId, year)
  return claimHousehold({ id: personId, spouseId, maritalStatus }, await childrenIn(db, year))
}

/** Recheck at confirmation too. A suggestion can predate a change to the household. */
async function onlyClaimant(db: Tx, claim: NewClaim) {
  const { personId, year, code } = claim
  const rules = await rulesIn(db, year)
  const allowed = rules && claimantsIn(findRelief(rules, code)?.eligibility)
  const household = await householdForClaims(db, personId, year)
  return resolveClaimant(allowed, household, claim)
}

async function checkChild(db: Tx, childId: string | null | undefined): Promise<void> {
  if (!childId) return
  const [child] = await db.select({ id: people.id }).from(people).where(and(eq(people.id, childId), eq(people.role, 'child')))
  found(child, 'child')
}

/** What every claim must pass before it is stored, however it arrives. */
export async function checkClaim(db: Tx, claim: Pick<NewClaim, 'personId' | 'year' | 'code' | 'amountSen' | 'childId'>, allow: ClaimCheck = {}): Promise<void> {
  await checkClaimable(db, claim.year, claim.code, allow)
  if (!Number.isSafeInteger(claim.amountSen) || claim.amountSen <= 0) throw refuse('Enter an amount above zero.')
  await getTaxpayer(db, claim.personId)
  await checkChild(db, claim.childId)
}

export async function addClaim(db: Tx, input: NewClaim): Promise<ClaimRow> {
  const { documentIds = [], ...claim } = input
  await checkClaim(db, claim)
  return db.transaction(async (tx) => {
    const { claimant, childId } = claim.claimant && (claim.claimant !== 'child' || claim.childId)
      ? claim : await onlyClaimant(tx, claim)
    const [row] = await tx.insert(claims).values({ ...claim, claimant, childId }).returning()
    const added = found(row, 'claim')
    for (const id of documentIds) await linkToClaim(tx, id, added.id)
    return added
  })
}

export type ClaimPatch = Partial<Pick<ClaimRow, 'code' | 'amountSen' | 'claimant' | 'childId' | 'note'>>

export async function updateClaim(db: Db, id: string, patch: ClaimPatch): Promise<void> {
  const [row] = await db.select().from(claims).where(eq(claims.id, id))
  const claim = found(row, 'claim')
  if (patch.code && patch.code !== claim.code) await checkClaimable(db, claim.year, patch.code)
  await checkChild(db, patch.childId)
  const next = { ...claim, ...patch }
  if (!next.claimant || (next.claimant === 'child' && !next.childId)) {
    const { claimant, childId } = await onlyClaimant(db, next)
    patch = { ...patch, claimant, childId }
  }
  await db.update(claims).set(patch).where(eq(claims.id, id))
}

/**
 * Makes a suggested claim count. It waits while one of its documents looks like another one kept twice: both copies may carry the
 * same suggestion, and confirming both would count one bill twice. A claim a person adds by hand is theirs to make, so only this step is held back.
 */
export async function confirmClaim(db: Db, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(claims).where(eq(claims.id, id)).for('update')
    const claim = found(row, 'claim')
    if (claim.status === 'confirmed') return
    const linked = await tx.select({ id: documentLinks.documentId }).from(documentLinks).where(eq(documentLinks.claimId, id))
    if ((await keptTwice(tx, claim.personId, linked.map(l => l.id))).size) {
      throw refuse('Its document may be kept twice. Open the document in Records and say which copy to keep, then confirm.', 409)
    }
    const { claimant, childId, claimantProblem } = await onlyClaimant(tx, claim)
    if (claimantProblem) throw refuse(claimantProblem, 409)
    if (!claimant || (claimant === 'child' && !childId)) throw refuse('Say who this claim was for first.', 409)
    await tx.update(claims).set({ status: 'confirmed', claimant, childId }).where(eq(claims.id, id))
  })
}

export async function removeClaim(db: Db, id: string): Promise<void> {
  await db.delete(claims).where(eq(claims.id, id))
}

export async function claimsIn(db: Db, personId: string, year: number) {
  const rows = await db.select().from(claims).where(and(eq(claims.personId, personId), eq(claims.year, year)))
    .orderBy(asc(claims.createdAt), asc(claims.id))
  const links = await db.select({ claimId: documentLinks.claimId, documentId: documentLinks.documentId, vendor: documents.vendor }).from(documentLinks)
    .innerJoin(claims, eq(claims.id, documentLinks.claimId))
    // A receipt in the bin proves nothing.
    .innerJoin(documents, and(eq(documents.id, documentLinks.documentId), isNull(documents.binnedAt)))
    .where(and(eq(claims.personId, personId), eq(claims.year, year)))
  return rows.map((r) => {
    const own = links.filter(l => l.claimId === r.id)
    return { ...r, documentIds: own.map(l => l.documentId), vendors: [...new Set(own.flatMap(l => l.vendor ?? []))] }
  })
}
