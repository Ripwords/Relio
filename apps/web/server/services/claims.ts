import { findRelief, otherClaimCodes, type Claimant, type Predicate } from '@relio/tax-rules'
import { and, asc, eq, inArray, isNotNull, isNull, lte } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { claims, documentLinks, documentPremiums, documents, people } from '../../db/schema'
import { answerKeys, blockedClaimant, claimHousehold, openToOthers, resolveClaimant, standing } from '../../shared/claimants'
import { issuerKey } from '../../shared/issuer'
import { usualWho, type Hold, type UsualAmount } from '../../shared/suggestions'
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

/** What a person has confirmed with a document from each issuer, in this year and the ones before it, and who each was for. A suggestion is no pattern, and a receipt in the bin proves nothing. */
export async function usualAmounts(db: Tx, personId: string, year: number): Promise<UsualAmount[]> {
  const rows = await db.select({ id: claims.id, code: claims.code, amountSen: claims.amountSen, claimant: claims.claimant, childId: claims.childId, among: claims.answeredAmong, vendor: documents.vendor })
    .from(claims).innerJoin(documentLinks, eq(documentLinks.claimId, claims.id))
    .innerJoin(documents, and(eq(documents.id, documentLinks.documentId), isNull(documents.binnedAt)))
    .where(and(eq(claims.personId, personId), eq(claims.status, 'confirmed'), lte(claims.year, year)))
  const seen = new Set<string>()
  return rows.flatMap(({ id, vendor, ...claim }) => {
    const issuer = issuerKey(vendor)
    // Two documents from one issuer on one claim are still one amount.
    if (!issuer || seen.has(`${id}|${issuer}`)) return []
    seen.add(`${id}|${issuer}`)
    return [{ issuer, ...claim }]
  })
}

/** Who a claim can be for, in its year as the household stands now. Looked up whenever an answer is saved or relied on: a suggestion can predate a change to the household. */
async function whoFor(db: Tx, { personId, year, code }: Pick<NewClaim, 'personId' | 'year' | 'code'>) {
  const rules = await rulesIn(db, year)
  const allowed = rules && claimantsIn(findRelief(rules, code)?.eligibility)
  const household = await householdForClaims(db, personId, year)
  return { known: !!rules, allowed, household, possible: answerKeys(allowed, household) }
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

/**
 * A suggested claim keeps only an answer it was given. The one answer possible today is not saved on it as if someone had chosen it:
 * by the time it is confirmed there may be a spouse or a child, and then it is asked.
 */
export async function addClaim(db: Tx, input: NewClaim): Promise<ClaimRow> {
  const { documentIds = [], ...claim } = input
  await checkClaim(db, claim)
  return db.transaction(async (tx) => {
    const who = await whoFor(tx, claim)
    const given = claim.status === 'suggested' || (claim.claimant && (claim.claimant !== 'child' || claim.childId))
    const { claimant, childId } = given ? claim : resolveClaimant(who.allowed, who.household, claim)
    const [row] = await tx.insert(claims).values({ ...claim, claimant, childId, answeredAmong: claimant ? who.possible : null }).returning()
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
  const who = await whoFor(db, next)
  let answer: Pick<ClaimRow, 'claimant' | 'childId'> | null = patch.claimant !== undefined || patch.childId !== undefined ? next : null
  // What counts has an answer wherever there is only one. A suggestion waits for its own until it is confirmed.
  if (next.status === 'confirmed' && (!next.claimant || (next.claimant === 'child' && !next.childId))) answer = resolveClaimant(who.allowed, who.household, next)
  // An answer given now was chosen from everyone possible now, so nobody is left to check it against.
  const answered = answer && { claimant: answer.claimant, childId: answer.childId ?? null, answeredAmong: answer.claimant ? who.possible : null, whoKept: [] }
  await db.update(claims).set({ ...patch, ...answered }).where(eq(claims.id, id))
}

/** What still stands between a suggested claim and counting, in words for the person. */
interface Held { reason: Hold, message: string }

/**
 * What every suggested claim must pass before it counts, however many are confirmed at once. It waits while one of its documents
 * looks like another one kept twice: both copies may carry the same suggestion, and confirming both would count one bill twice.
 * A claim a person adds by hand is theirs to make, so only this step is held back.
 */
async function settled(tx: Tx, claim: ClaimRow, usual: readonly UsualAmount[]): Promise<{ held: Held } | Pick<ClaimRow, 'childId' | 'answeredAmong'> & { claimant: Claimant }> {
  const linked = await tx.select({ id: documentLinks.documentId, vendor: documents.vendor, binnedAt: documents.binnedAt }).from(documentLinks)
    .innerJoin(documents, eq(documents.id, documentLinks.documentId)).where(eq(documentLinks.claimId, claim.id))
  if ((await keptTwice(tx, claim.personId, linked.map(l => l.id))).size) {
    return { held: { reason: 'duplicate', message: 'Its document may be kept twice. Open the document in Records and say which copy to keep, then confirm.' } }
  }
  const vendors = linked.flatMap(l => l.vendor && !l.binnedAt ? [l.vendor] : [])
  const who = await whoFor(tx, claim)
  const { claimant, childId, claimantProblem } = resolveClaimant(who.allowed, who.household, standing(who.allowed, who.household, claim), usualWho(usual, vendors, claim.code, who.possible))
  if (claimantProblem) return { held: { reason: blockedClaimant(claimantProblem) ? 'nobody' : 'who', message: claimantProblem } }
  if (!claimant || (claimant === 'child' && !childId)) return { held: { reason: 'who', message: 'Say who this claim was for first.' } }
  return { claimant, childId, answeredAmong: who.possible }
}

/** Makes a suggested claim count. */
export async function confirmClaim(db: Db, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(claims).where(eq(claims.id, id)).for('update')
    const claim = found(row, 'claim')
    if (claim.status === 'confirmed') return
    const answer = await settled(tx, claim, await usualAmounts(tx, claim.personId, claim.year))
    if ('held' in answer) throw refuse(answer.held.message, 409)
    await tx.update(claims).set({ status: 'confirmed', ...answer }).where(eq(claims.id, id))
  })
}

/** A claim one press confirmed, as that press left it, with what it filled in: enough to put it back exactly, and to see whether it was changed since. */
export interface Confirmed extends Pick<ClaimRow, 'id' | 'code' | 'amountSen' | 'claimant' | 'childId' | 'note'> {
  was: Pick<ClaimRow, 'claimant' | 'childId' | 'answeredAmong'>
}

export interface ConfirmManyResult {
  confirmed: Confirmed[]
  /** Confirmed before the press, so not this press's to undo. */
  already: string[]
  /** Still suggested, each with why. `gone`: removed since, or never this person's. */
  left: { id: string, reason: Hold | 'gone', message: string }[]
}

/**
 * Confirms the suggested claims a person ticked, in one step. Each passes what `confirmClaim` checks. One that does not is left
 * as it was and named with its reason, and the rest still count: a claim waiting for an answer should not hold back thirty that are not.
 */
export async function confirmMany(db: Db, personId: string, claimIds: readonly string[]): Promise<ConfirmManyResult> {
  await getTaxpayer(db, personId)
  const ids = [...new Set(claimIds)].sort()
  const result: ConfirmManyResult = { confirmed: [], already: [], left: [] }
  if (!ids.length) return result
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(claims).where(and(eq(claims.personId, personId), inArray(claims.id, ids))).orderBy(claims.id).for('update')
    // Read before anything is confirmed: every ticked claim is judged by what the list showed, not by the claims confirmed beside it.
    const usual = new Map<number, UsualAmount[]>()
    for (const year of new Set(rows.map(r => r.year))) usual.set(year, await usualAmounts(tx, personId, year))
    for (const id of ids) {
      const claim = rows.find(r => r.id === id)
      if (!claim) result.left.push({ id, reason: 'gone', message: 'It was removed.' })
      else if (claim.status === 'confirmed') result.already.push(id)
      else {
        const answer = await settled(tx, claim, usual.get(claim.year) ?? [])
        if ('held' in answer) result.left.push({ id, ...answer.held })
        else {
          await tx.update(claims).set({ status: 'confirmed', ...answer }).where(eq(claims.id, id))
          const { code, amountSen, note } = claim
          const { claimant, childId } = answer
          result.confirmed.push({ id, code, amountSen, note, claimant, childId, was: { claimant: claim.claimant, childId: claim.childId, answeredAmong: claim.answeredAmong } })
        }
      }
    }
    return result
  })
}

/**
 * Undoes `confirmMany`: exactly the claims it confirmed go back to suggested, as they were, in one step. One that was changed, removed
 * or already put back since is left alone and named. Only this person's are touched.
 */
export async function undoConfirmed(db: Db, personId: string, confirmed: readonly Confirmed[]): Promise<{ undone: string[], changed: string[] }> {
  const wanted = [...new Map(confirmed.map(c => [c.id, c])).values()].sort((a, b) => (a.id < b.id ? -1 : 1))
  const result: { undone: string[], changed: string[] } = { undone: [], changed: [] }
  if (!wanted.length) return result
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(claims).where(and(eq(claims.personId, personId), inArray(claims.id, wanted.map(c => c.id)))).orderBy(claims.id).for('update')
    for (const { id, was, ...then } of wanted) {
      const now = rows.find(r => r.id === id)
      const same = now?.status === 'confirmed' && now.code === then.code && now.amountSen === then.amountSen
        && now.claimant === then.claimant && now.childId === then.childId && now.note === then.note
      if (!same) result.changed.push(id)
      else {
        await tx.update(claims).set({ status: 'suggested', claimant: was.claimant, childId: was.childId, answeredAmong: was.answeredAmong }).where(eq(claims.id, id))
        result.undone.push(id)
      }
    }
    return result
  })
}

/**
 * Leaves the confirmed claims of a year for the person themselves, now that they could be for a spouse or a first child, and stops saying so.
 * Nothing about a claim changes, and it is no answer: the next bill from the same issuer is still asked about.
 */
export async function keepWho(db: Db, personId: string, year: number): Promise<Kept[]> {
  await getTaxpayer(db, personId)
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(claims).where(and(eq(claims.personId, personId), eq(claims.year, year), eq(claims.status, 'confirmed'))).orderBy(claims.id).for('update')
    const kept: Kept[] = []
    for (const claim of rows) {
      const who = openToOthers(claim, (await whoFor(tx, claim)).possible)
      if (!who.length) continue
      await tx.update(claims).set({ whoKept: [...claim.whoKept, ...who] }).where(eq(claims.id, claim.id))
      kept.push({ id: claim.id, who })
    }
    return kept
  })
}

/** What one Dismiss marked: enough to take exactly that back. */
export interface Kept { id: string, who: ('spouse' | 'child')[] }

/** Takes back one Dismiss, so the line on Year says those claims again. An earlier Dismiss of the same claim stays. */
export async function undoKeptWho(db: Db, personId: string, kept: readonly Kept[]): Promise<void> {
  await getTaxpayer(db, personId)
  await db.transaction(async (tx) => {
    const rows = await tx.select().from(claims).where(and(eq(claims.personId, personId), inArray(claims.id, kept.map(k => k.id)))).orderBy(claims.id).for('update')
    for (const claim of rows) {
      const back = new Set<Claimant>(kept.find(k => k.id === claim.id)?.who)
      await tx.update(claims).set({ whoKept: claim.whoKept.filter(w => !back.has(w)) }).where(eq(claims.id, claim.id))
    }
  })
}

/**
 * Answers saved before Relio kept what each was chosen from get the choices of their year as it stands now: the nearest thing on record.
 * Run when the server starts. It touches a claim once, and never one that has its record. Returns how many it filled in.
 */
export async function stampKnownAnswers(db: Db): Promise<number> {
  const rows = await db.select().from(claims).where(and(isNotNull(claims.claimant), isNull(claims.answeredAmong))).orderBy(claims.id)
  const seen = new Map<string, string[] | null>()
  let stamped = 0
  for (const claim of rows) {
    const key = `${claim.personId}|${claim.year}|${claim.code}`
    if (!seen.has(key)) {
      const who = await whoFor(db, claim)
      seen.set(key, who.known ? who.possible : null)
    }
    const answeredAmong = seen.get(key)
    if (!answeredAmong) continue
    stamped += (await db.update(claims).set({ answeredAmong }).where(and(eq(claims.id, claim.id), isNull(claims.answeredAmong))).returning({ id: claims.id })).length
  }
  return stamped
}

/** A statement line whose claim is removed remembers what it offered, so settling the statement does not suggest it again by itself. */
export async function removeClaim(db: Db, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const lines = (await tx.select({ id: documentPremiums.id }).from(documentPremiums).where(eq(documentPremiums.claimId, id))).map(l => l.id)
    const [gone] = await tx.delete(claims).where(eq(claims.id, id)).returning({ code: claims.code, amountSen: claims.amountSen })
    if (gone && lines.length) await tx.update(documentPremiums).set({ offered: `${gone.code}:${gone.amountSen}` }).where(inArray(documentPremiums.id, lines))
  })
}

export async function claimsIn(db: Db, personId: string, year: number) {
  const rows = await db.select().from(claims).where(and(eq(claims.personId, personId), eq(claims.year, year)))
    .orderBy(asc(claims.createdAt), asc(claims.id))
  const links = await db.select({ claimId: documentLinks.claimId, documentId: documentLinks.documentId, vendor: documents.vendor, date: documents.documentDate }).from(documentLinks)
    .innerJoin(claims, eq(claims.id, documentLinks.claimId))
    // A receipt in the bin proves nothing.
    .innerJoin(documents, and(eq(documents.id, documentLinks.documentId), isNull(documents.binnedAt)))
    .where(and(eq(claims.personId, personId), eq(claims.year, year)))
  return rows.map((r) => {
    const own = links.filter(l => l.claimId === r.id)
    return { ...r, documentDate: own[0]?.date ?? null, documentIds: own.map(l => l.documentId), vendors: [...new Set(own.flatMap(l => l.vendor ?? []))] }
  })
}
