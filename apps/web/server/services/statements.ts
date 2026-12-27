import type { Coverage, CoverageCode, Insured, PremiumKind } from '@relio/tax-rules'
import { assess, type ReliefResult } from '@relio/tax-engine'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { claims, documentLinks, documentPremiums, documents, people, policyAnswers } from '../../db/schema'
import { BY_PREMIUM } from '../../shared/repeat-bills'
import {
  ALREADY_USED, attachClaims, coverageFor, judgeLine, offerOf, policyKey,
  type LineClaim, type LineContext, type PremiumLine, type Settling, type Statement,
} from '../../shared/statements'
import { addClaim, checkClaim, householdForClaims } from './claims'
import { found, refuse, yearOf, type Tx } from './common'
import { linkToClaim, lockDocument } from './documents'
import { offReason, rulesIn } from './rules'
import { prepare } from './year'

type Row = typeof documentPremiums.$inferSelect
/** What judging a statement needs of its document. Never its text, which stays encrypted and unread. */
const docFields = { id: documents.id, personId: documents.personId, year: documents.year, kind: documents.kind, documentDate: documents.documentDate, fileName: documents.fileName, vendor: documents.vendor }
type Doc = Pick<typeof documents.$inferSelect, keyof typeof docFields>

/** One line as a reading copied it from the statement. */
export interface ReadPremium {
  label: string, policyNo: string | null, coverageType: string | null
  kind: PremiumKind, insured: Insured | null, amountSen: number | null
}

const sameLine = (a: ReadPremium, b: ReadPremium): boolean => {
  const text = (s: string | null): string => (s ?? '').trim().toUpperCase()
  return text(a.policyNo) === text(b.policyNo) && text(a.coverageType) === text(b.coverageType) && text(a.label) === text(b.label) && a.amountSen === b.amountSen
}

/**
 * Keeps the lines of a statement as this reading copied them, in place of the last reading's.
 * What the person said about a line, and the claim it made, stay with the line when the new reading finds it again.
 */
export async function keepPremiums(tx: Tx, documentId: string, lines: readonly ReadPremium[], issuedToOther: boolean): Promise<void> {
  const before = await tx.select().from(documentPremiums).where(eq(documentPremiums.documentId, documentId)).orderBy(asc(documentPremiums.position))
  await tx.delete(documentPremiums).where(eq(documentPremiums.documentId, documentId))
  if (!lines.length) return
  await tx.insert(documentPremiums).values(lines.map((line, position) => {
    const at = before.findIndex(old => sameLine(old, line))
    const [was] = at < 0 ? [] : before.splice(at, 1)
    return { ...line, documentId, position, issuedToOther, chosen: was?.chosen ?? null, said: was?.said ?? null, offered: was?.offered ?? null, claimId: was?.claimId ?? null }
  }))
}

export interface StatementsWhere { year?: number, documentIds?: readonly string[] }

interface Judged {
  doc: Doc
  statement: Statement
  steps: { row: Row, claim: LineClaim | undefined, settle: Settling }[]
}

const flat = (list: ReliefResult[]): ReliefResult[] => list.flatMap(r => [r, ...flat(r.children)])

/** What is left under the limit of each insurance relief, going by what is confirmed. Null when the year cannot be worked out. */
async function roomIn(db: Tx, personId: string, year: number): Promise<LineContext['room']> {
  const rules = await rulesIn(db, year)
  if (!rules) return undefined
  // The year's inputs are read through the same connection, so claims made in this step are seen.
  const { input } = await prepare(db, personId, year)
  const left = new Map(flat(assess(rules, input).reliefs).map(r => [r.code, r.leftSen]))
  return { LIFE_INSURANCE: left.get('LIFE_INSURANCE'), INSURANCE_EDU_MEDICAL: left.get('INSURANCE_EDU_MEDICAL') }
}

/**
 * Every premium statement of a person, each line judged by the rules as the records stand: the one source for the chat,
 * the document and Year, and for what settling does. A document in the bin is left out.
 */
async function judged(db: Tx, personId: string, where: StatementsWhere): Promise<Judged[]> {
  if (where.documentIds && !where.documentIds.length) return []
  const rows = await db.select({ line: documentPremiums, doc: docFields }).from(documentPremiums)
    .innerJoin(documents, eq(documents.id, documentPremiums.documentId))
    .where(and(
      eq(documents.personId, personId), isNull(documents.binnedAt),
      where.year === undefined ? undefined : eq(documents.year, where.year),
      where.documentIds ? inArray(documents.id, [...where.documentIds]) : undefined,
    )).orderBy(asc(documents.receivedAt), asc(documents.id), asc(documentPremiums.position))
  if (!rows.length) return []
  const docs = [...new Map(rows.map(r => [r.doc.id, r.doc])).values()]
  const linked = await db.select({ documentId: documentLinks.documentId, id: claims.id, code: claims.code, amountSen: claims.amountSen, status: claims.status, note: claims.note })
    .from(documentLinks).innerJoin(claims, eq(claims.id, documentLinks.claimId))
    .where(inArray(documentLinks.documentId, docs.map(d => d.id))).orderBy(asc(claims.createdAt), asc(claims.id))
  const answers = new Map((await db.select().from(policyAnswers).where(eq(policyAnswers.personId, personId))).map(a => [a.policyKey, a.pays]))

  const years = new Map<number, Pick<LineContext, 'hasChild' | 'off' | 'room'>>()
  const result: Judged[] = []
  for (const doc of docs) {
    const lines = rows.filter(r => r.doc.id === doc.id).map(r => r.line)
    let known = years.get(doc.year)
    if (!known) {
      const rules = await rulesIn(db, doc.year)
      known = {
        hasChild: (await householdForClaims(db, personId, doc.year)).children.length > 0,
        off: code => rules ? offReason(rules, code) : null,
        // Only a line with two ways open and no choice made goes by the room left.
        room: rows.some(r => r.doc.year === doc.year && coverageFor(r.line) === 'criticalIllness' && !r.line.chosen) ? await roomIn(db, personId, doc.year) : undefined,
      }
      years.set(doc.year, known)
    }
    const own = linked.filter(c => c.documentId === doc.id)
    const byLine = attachClaims(lines, own.filter(c => BY_PREMIUM.includes(c.code)))
    const taken = new Set([...byLine.values()].map(c => c.id))
    const dated = doc.documentDate === null ? doc.year : yearOf(doc.documentDate)
    const blocked = doc.kind !== 'receipt' ? 'This document is not marked as a receipt.'
      : dated !== doc.year ? `This document is for ${dated}, not ${doc.year}.`
        : own.some(c => !taken.has(c.id)) ? ALREADY_USED : null
    const other = lines.filter(l => l.issuedToOther)
    const said = other.map(l => answers.get(policyKey(l.policyNo, doc.id)))
    const steps = lines.map((row) => {
      const line: PremiumLine = row
      const claim = byLine.get(row.id)
      return { row, claim, ...judgeLine(line, claim, { ...known, year: doc.year, blocked, pays: answers.get(policyKey(row.policyNo, doc.id)) }) }
    })
    result.push({
      doc, steps: steps.map(({ row, claim, settle }) => ({ row, claim, settle })),
      statement: {
        documentId: doc.id, fileName: doc.fileName, vendor: doc.vendor, year: doc.year,
        pays: !other.length ? null : said.some(a => a === undefined) ? 'ask' : said.every(a => a === false) ? 'no' : 'yes',
        lines: steps.map(s => s.line),
      },
    })
  }
  return result
}

/** The premium statements of a person, for one year or for these documents, as every page shows them. Nothing is changed. */
export async function statementsOf(db: Tx, personId: string, where: StatementsWhere): Promise<Statement[]> {
  return (await judged(db, personId, where)).map(j => j.statement)
}

/**
 * Brings the suggested claims of a person's statements in line with the rules as the records stand now: a line that counts and was
 * never offered becomes a suggested claim, a suggestion the rules no longer give is withdrawn or changed, and one the person removed
 * is not made again. A confirmed claim is the person's choice, and is never touched. Returns the claims it suggested.
 */
export async function settleStatements(tx: Tx, personId: string, where: StatementsWhere = {}): Promise<{ id: string, code: string }[]> {
  const made: { id: string, code: string }[] = []
  for (const { doc, steps } of await judged(tx, personId, where)) {
    for (const { row, claim, settle } of steps) {
      const set = async (patch: Partial<Row>): Promise<void> => { await tx.update(documentPremiums).set(patch).where(eq(documentPremiums.id, row.id)) }
      if (settle.do === 'suggest') {
        const added = await addClaim(tx, { personId, year: doc.year, code: settle.code, amountSen: settle.amountSen, claimant: null, note: row.label, status: 'suggested', documentIds: [doc.id] })
        made.push({ id: added.id, code: added.code })
        await set({ claimId: added.id, offered: offerOf(settle) })
      }
      else if (settle.do === 'change') {
        await tx.update(claims).set({ code: settle.code, amountSen: settle.amountSen }).where(and(eq(claims.id, settle.claimId), eq(claims.status, 'suggested')))
        await set({ claimId: settle.claimId, offered: offerOf(settle) })
      }
      else if (settle.do === 'withdraw') {
        await tx.delete(claims).where(and(eq(claims.id, settle.claimId), eq(claims.status, 'suggested')))
        await set({ claimId: null, offered: null })
      }
      else if (claim && claim.id !== row.claimId) await set({ claimId: claim.id })
    }
  }
  return made
}

/** Settles everyone's statements, after something about the household changed: a child added or removed decides whether education insurance counts. */
export async function settleEveryone(db: Db): Promise<void> {
  const taxpayers = await db.select({ id: people.id }).from(people).where(eq(people.role, 'taxpayer'))
  for (const { id } of taxpayers) await db.transaction(tx => settleStatements(tx, id))
}

const lineOf = async (tx: Tx, id: string): Promise<{ row: Row, doc: Doc }> => {
  const [row] = await tx.select().from(documentPremiums).where(eq(documentPremiums.id, id))
  const line = found(row, 'line')
  return { row: line, doc: await lockDocument(tx, line.documentId) }
}

/**
 * Whether the person pays for the policies on a statement issued to someone else. Kept by policy number, so the next statement of
 * the same policy does not ask. Null forgets the answer, and the statement asks again.
 */
export async function answerPays(db: Db, documentId: string, pays: boolean | null): Promise<void> {
  await db.transaction(async (tx) => {
    const doc = await lockDocument(tx, documentId)
    const lines = await tx.select().from(documentPremiums).where(and(eq(documentPremiums.documentId, documentId), eq(documentPremiums.issuedToOther, true)))
    const keys = [...new Set(lines.map(l => policyKey(l.policyNo, documentId)))]
    if (!keys.length) throw refuse('This statement is issued to you, so there is nothing to answer.')
    if (pays === null) await tx.delete(policyAnswers).where(and(eq(policyAnswers.personId, doc.personId), inArray(policyAnswers.policyKey, keys)))
    else {
      await tx.insert(policyAnswers).values(keys.map(policyKey => ({ personId: doc.personId, policyKey, pays })))
        .onConflictDoUpdate({ target: [policyAnswers.personId, policyAnswers.policyKey], set: { pays } })
    }
    await settleStatements(tx, doc.personId)
  })
}

export interface LineSay {
  /** The relief picked where the rules leave a choice. Null goes back to what is worth more. */
  chosen?: CoverageCode | null
  /** What the line covers, where the printed type is not known. Null goes back to what is printed. */
  said?: Coverage | 'none' | null
  /** Suggest it again, after the person removed the suggestion. */
  again?: true
}

/** What the person says about one line. Its suggested claim follows at once. */
export async function sayLine(db: Db, id: string, say: LineSay): Promise<void> {
  await db.transaction(async (tx) => {
    const { doc } = await lineOf(tx, id)
    await tx.update(documentPremiums).set({
      ...(say.chosen !== undefined ? { chosen: say.chosen } : {}),
      // Another kind of cover has other reliefs to pick between.
      ...(say.said !== undefined ? { said: say.said, chosen: null } : {}),
      ...(say.again ? { offered: null } : {}),
    }).where(eq(documentPremiums.id, id))
    await settleStatements(tx, doc.personId, { documentIds: [doc.id] })
  })
}

/** A claim a line's Remove took, as it was, to put back exactly. */
export type TakenLineClaim = Omit<typeof claims.$inferSelect, 'createdAt'> & { createdAt: string }

/** Removes the claim of a line, confirmed or not, and hands it back so that it can be undone. Null when it has none. */
export async function removeLineClaim(db: Db, id: string): Promise<TakenLineClaim | null> {
  return db.transaction(async (tx) => {
    const { row, doc } = await lineOf(tx, id)
    const [judgedDoc] = await judged(tx, doc.personId, { documentIds: [doc.id] })
    const claimId = judgedDoc?.steps.find(s => s.row.id === row.id)?.claim?.id
    if (!claimId) return null
    const [gone] = await tx.delete(claims).where(and(eq(claims.id, claimId), eq(claims.personId, doc.personId))).returning()
    if (!gone) return null
    await tx.update(documentPremiums).set({ claimId: null, offered: offerOf(gone) }).where(eq(documentPremiums.id, id))
    return { ...gone, createdAt: gone.createdAt.toISOString() }
  })
}

/** Undoes `removeLineClaim`: the claim comes back as it was, on its line and its document. Doing it twice changes nothing more. */
export async function restoreLineClaim(db: Db, id: string, taken: TakenLineClaim): Promise<void> {
  await db.transaction(async (tx) => {
    const { doc } = await lineOf(tx, id)
    if (taken.personId !== doc.personId) throw refuse('This document belongs to someone else in your household.')
    const claim = { ...taken, createdAt: new Date(taken.createdAt) }
    await checkClaim(tx, claim, { switchedOff: true })
    const [made] = await tx.insert(claims).values(claim).onConflictDoNothing().returning({ id: claims.id })
    if (!made) return
    await linkToClaim(tx, doc.id, made.id)
    await tx.update(documentPremiums).set({ claimId: made.id }).where(eq(documentPremiums.id, id))
  })
}

/** The documents among these that carry an insurance claim and have no lines kept: read before each line was checked against the rules. */
export async function uncheckedStatements(db: Tx, documentIds: readonly string[]): Promise<string[]> {
  if (!documentIds.length) return []
  const kept = new Set((await db.select({ id: documentPremiums.documentId }).from(documentPremiums).where(inArray(documentPremiums.documentId, [...documentIds]))).map(r => r.id))
  return [...new Set(documentIds)].filter(id => !kept.has(id))
}
