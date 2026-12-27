import { isError } from 'h3'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { claims, documentLinks, documents } from '../../db/schema'
import { answerKeys, covers, resolveClaimant } from '../../shared/claimants'
import { issuerKey } from '../../shared/issuer'
import { datedElsewhere, habitsOf, waitsForRelief, type IssuerHabit } from '../../shared/repeat-bills'
import { addClaim, householdForClaims } from './claims'
import { refuse, type Tx } from './common'
import { documentsIn } from './documents'
import { rulesIn } from './rules'
import { claimChoices } from './year'

/** What an issuer's bills have all been claimed under, with the relief as the year's rules name it. */
export type NamedHabit = IssuerHabit & { name: string }

/** The issuers whose bills a person has always claimed the same way, going by the confirmed claims of the year, or else of the year before. */
export async function repeatHabits(db: Tx, personId: string, year: number): Promise<NamedHabit[]> {
  if (!await rulesIn(db, year)) return []
  const rows = await db.select({ code: claims.code, claimant: claims.claimant, childId: claims.childId, among: claims.answeredAmong, year: claims.year, vendor: documents.vendor })
    .from(claims).innerJoin(documentLinks, eq(documentLinks.claimId, claims.id))
    // A receipt in the bin proves nothing.
    .innerJoin(documents, and(eq(documents.id, documentLinks.documentId), isNull(documents.binnedAt)))
    .where(and(eq(claims.personId, personId), eq(claims.status, 'confirmed'), inArray(claims.year, [year, year - 1])))
    .orderBy(claims.createdAt, claims.id)
  const past = rows.flatMap(({ vendor, ...claim }) => {
    const issuer = issuerKey(vendor)
    return issuer ? [{ ...claim, issuer }] : []
  })
  if (!past.length) return []
  const choices = await claimChoices(db, year)
  const household = await householdForClaims(db, personId, year)
  const possible = (code: string): string[] => answerKeys(choices.find(c => c.code === code)?.claimants ?? null, household)
  // A bill claimed when nobody else was possible says nothing about a spouse or a child there is now.
  // One for somebody who is no longer possible still counts against the issuer: one press claims at once, so it is not offered where the bills were ever for two people.
  const habits = habitsOf(past, year, choices.map(c => c.code), claim => covers(claim.among, possible(claim.code)))
  return habits.flatMap((habit) => {
    const choice = choices.find(c => c.code === habit.code)
    if (!choice) return []
    const { claimant, childId, claimantProblem } = resolveClaimant(choice.claimants, household, habit)
    if (claimantProblem) return []
    // With nobody settled the relief is still known, and the person is asked who each bill was for.
    return [{ ...habit, claimant, childId, name: choice.name }]
  })
}

export interface RepeatInput {
  personId: string
  year: number
  /** The key of the issuer whose bills these are. */
  issuer: string
  /** The receipts the person was shown. Nothing else is claimed, and of these only what still waits. */
  documentIds: string[]
}

export interface RepeatResult {
  code: string
  name: string
  /** One confirmed claim for each receipt, to hand back if the person changes their mind. */
  created: { claimId: string, documentId: string }[]
  /** The receipts left as they were, each with why. */
  skipped: { documentId: string, reason: string }[]
}

/**
 * Claims the waiting bills of one issuer under the relief its other bills are under: one confirmed claim for each, for the total on it.
 * A bill dated in another year than it is filed under, or with no date, is skipped: it is not known to be this year's.
 * Every claim goes through `addClaim`, so whatever that refuses is skipped and the rest are still claimed. All of it is saved together or not at all.
 */
export async function claimRepeats(db: Db, input: RepeatInput): Promise<RepeatResult> {
  const { personId, year } = input
  const ids = [...new Set(input.documentIds)].sort()
  return db.transaction(async (tx) => {
    // Held until the end, so a receipt cannot be claimed or moved by another window in between.
    if (ids.length) await tx.select({ id: documents.id }).from(documents).where(inArray(documents.id, ids)).orderBy(documents.id).for('update')
    const habit = (await repeatHabits(tx, personId, year)).find(h => h.issuer === input.issuer)
    if (!habit) throw refuse('These bills no longer have one relief to go under. Open each one to claim it.', 409)
    if (!habit.claimant || (habit.claimant === 'child' && !habit.childId)) throw refuse('Say who these bills were for. Open each one to claim it.', 409)
    const listed = new Map((await documentsIn(tx, personId, year)).map(d => [d.id, d]))
    const result: RepeatResult = { code: habit.code, name: habit.name, created: [], skipped: [] }
    for (const documentId of ids) {
      const item = listed.get(documentId)
      const skip = (reason: string): void => { result.skipped.push({ documentId, reason }) }
      if (!item) skip(`It is no longer in your ${year} records.`)
      else if (item.duplicateOf.length) skip('It may be kept twice.')
      else if (!waitsForRelief(item) || item.issuer?.key !== habit.issuer) skip('It no longer waits for a relief.')
      else if (datedElsewhere(item) === 'none') skip('It has no date.')
      else if (datedElsewhere(item) !== null) skip(`It is dated ${datedElsewhere(item)}, not ${year}.`)
      else if (!item.totalSen) skip('It has no total.')
      else {
        try {
          const claim = await addClaim(tx, { personId, year, code: habit.code, amountSen: item.totalSen, claimant: habit.claimant, childId: habit.childId, status: 'confirmed', documentIds: [documentId] })
          result.created.push({ claimId: claim.id, documentId })
        }
        catch (error) {
          // What the person can act on is said of this receipt. Anything else is a fault, and nothing is saved.
          if (!isError(error) || error.statusCode >= 500) throw error
          skip(error.statusMessage ?? error.message)
        }
      }
    }
    return result
  })
}

/** Undoes `claimRepeats`: removes the claims it made, and only this person's. The receipts go back to waiting. Doing it twice changes nothing more. */
export async function undoRepeats(db: Db, personId: string, claimIds: string[]): Promise<void> {
  if (!claimIds.length) return
  await db.delete(claims).where(and(eq(claims.personId, personId), inArray(claims.id, claimIds)))
}
