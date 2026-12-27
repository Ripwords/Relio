import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { claims, documentLinks, documentRefusals, documents, incomeEvents, incomeSources, people, transfers, type TransferWhat } from '../../db/schema'
import { matchProof, type Figure, type Paper } from '../../shared/proof-match'
import { decryptText } from '../utils/encryption'
import { found, refuse, yearOf, type Tx } from './common'
import { linkToClaim, linkToSource, lockDocument } from './documents'
import { addEvent, removeEvent } from './income'

/** What a document can be proof for: a claim, an income in general, or one payment or cost of an income. */
export type ProofTarget = { claimId: string } | { sourceId: string } | { eventId: string }

const pairOn = (table: typeof documentLinks | typeof documentRefusals, documentId: string, target: ProofTarget) => and(
  eq(table.documentId, documentId),
  'claimId' in target ? eq(table.claimId, target.claimId) : 'sourceId' in target ? eq(table.sourceId, target.sourceId) : eq(table.eventId, target.eventId),
)

/** Whose the claim, income or payment is. */
async function ownerOf(tx: Tx, target: ProofTarget): Promise<string> {
  if ('claimId' in target) {
    const [row] = await tx.select({ personId: claims.personId }).from(claims).where(eq(claims.id, target.claimId))
    return found(row, 'claim').personId
  }
  if ('sourceId' in target) {
    const [row] = await tx.select({ personId: incomeSources.personId }).from(incomeSources).where(and(eq(incomeSources.id, target.sourceId), isNull(incomeSources.removedAt)))
    return found(row, 'income').personId
  }
  const [row] = await tx.select({ personId: incomeSources.personId }).from(incomeEvents).innerJoin(incomeSources, eq(incomeSources.id, incomeEvents.sourceId))
    .where(and(eq(incomeEvents.id, target.eventId), isNull(incomeSources.removedAt)))
  return found(row, 'payment').personId
}

/**
 * Uses a document as proof because the person said so. Their word wins: a link the matching made becomes theirs, and "not this
 * document" is forgotten for the pair. A payslip or EA form is one employer's, so giving it to an income takes it off any other:
 * `replaced` is the incomes it was taken off. A link is evidence and changes no figure.
 */
export async function linkProof(tx: Tx, documentId: string, target: ProofTarget): Promise<{ replaced: string[] }> {
  let replaced: string[] = []
  if ('claimId' in target) await linkToClaim(tx, documentId, target.claimId)
  else if ('sourceId' in target) replaced = await linkToSource(tx, documentId, target.sourceId)
  else {
    const personId = await ownerOf(tx, target)
    const row = await lockDocument(tx, documentId)
    if (row.personId !== personId) throw refuse('This document belongs to someone else in your household.')
    await tx.insert(documentLinks).values({ documentId, eventId: target.eventId }).onConflictDoNothing()
  }
  await tx.update(documentLinks).set({ auto: false }).where(pairOn(documentLinks, documentId, target))
  await tx.delete(documentRefusals).where(pairOn(documentRefusals, documentId, target))
  return { replaced }
}

/** What taking a document off as proof removed, as the page holds it to hand back if the person changes their mind. */
export interface TakenProof {
  target: ProofTarget
  /** Whether anything was there to take off. */
  removed: boolean
  /** The link was one the matching made. */
  auto: boolean
  /** The payment that had been added from this notice of money received, which went with it. */
  payment: { sourceId: string, date: string, amountSen: number, label: string | null } | null
  /** What the notice of money received had been accepted as, which was taken back. */
  transfer: { what: TransferWhat, sourceId: string | null, decidedAt: string | null } | null
}

/**
 * Takes a document off as proof for a claim, an income or a payment. Nothing else changes: no figure, no document, and what was
 * accepted from a payslip or EA form into the income stays the person's figure. Two things do follow, because they are the same answer:
 * a payment that was added from this notice of money received goes with it, and a notice accepted as proof of pay from that job waits again.
 * The pair is remembered as "not this document", so the matching never links or offers it again and a payslip stops counting for that job.
 */
export async function unlinkProof(db: Db, documentId: string, target: ProofTarget): Promise<TakenProof> {
  return db.transaction(async (tx) => {
    const row = await lockDocument(tx, documentId)
    const [answer] = row.kind === 'transfer' ? await tx.select().from(transfers).where(eq(transfers.documentId, documentId)) : []
    const accepted = answer?.what ? { what: answer.what, sourceId: answer.sourceId, decidedAt: answer.decidedAt?.toISOString() ?? null } : null
    const waitAgain = () => tx.update(transfers).set({ what: null, sourceId: null, decidedAt: null }).where(eq(transfers.documentId, documentId))
    if ('eventId' in target) {
      const [event] = await tx.select().from(incomeEvents).where(eq(incomeEvents.id, target.eventId))
      if (event?.documentId === documentId) {
        await removeEvent(tx, event.id)
        await waitAgain()
        return { target, removed: true, auto: false, payment: { sourceId: event.sourceId, date: event.date, amountSen: event.amountSen, label: event.label }, transfer: accepted }
      }
    }
    const [gone] = await tx.delete(documentLinks).where(pairOn(documentLinks, documentId, target)).returning({ auto: documentLinks.auto })
    if (!gone) return { target, removed: false, auto: false, payment: null, transfer: null }
    await tx.insert(documentRefusals).values({ documentId, ...target }).onConflictDoNothing()
    const wasPayProof = 'sourceId' in target && accepted?.what === 'job' && accepted.sourceId === target.sourceId
    if (wasPayProof) await waitAgain()
    return { target, removed: true, auto: gone.auto, payment: null, transfer: wasPayProof ? accepted : null }
  })
}

/**
 * Undoes `unlinkProof` exactly: the link is back as it was, the payment that went with it is added again with its notice, the notice
 * is accepted as it had been, and "not this document" is forgotten. Doing it twice changes nothing more. What comes back from the page
 * is not taken on trust: the claim, income or payment must still exist and be the document owner's.
 */
export async function restoreProof(db: Db, documentId: string, taken: TakenProof): Promise<void> {
  if (!taken.removed) return
  await db.transaction(async (tx) => {
    const row = await lockDocument(tx, documentId)
    if (taken.payment) {
      const { sourceId, ...payment } = taken.payment
      if (await ownerOf(tx, { sourceId }) !== row.personId) throw refuse('This document belongs to someone else in your household.')
      const [counted] = await tx.select({ id: incomeEvents.id }).from(incomeEvents).where(eq(incomeEvents.documentId, documentId))
      if (!counted) await addEvent(tx, sourceId, { kind: 'paid', ...payment, documentId })
    }
    else {
      if (await ownerOf(tx, taken.target) !== row.personId) throw refuse('This document belongs to someone else in your household.')
      await tx.insert(documentLinks).values({ documentId, ...taken.target, auto: taken.auto }).onConflictDoNothing()
      await tx.delete(documentRefusals).where(pairOn(documentRefusals, documentId, taken.target))
    }
    if (taken.transfer && row.kind === 'transfer') {
      const decided = { what: taken.transfer.what, sourceId: taken.transfer.sourceId, decidedAt: taken.transfer.decidedAt ? new Date(taken.transfer.decidedAt) : new Date() }
      await tx.insert(transfers).values({ documentId, ...decided }).onConflictDoUpdate({ target: transfers.documentId, set: decided })
    }
  })
}

/** A document as a figure's row names it: who it is from, its day and its amount. */
export interface ProofDocument { id: string, title: string, date: string | null, totalSen: number | null, auto: boolean }
/** The documents that support one figure, and the ones that may: those are offered, never linked without a press. */
export interface FigureProof { documents: ProofDocument[], possible: ProofDocument[] }

/** Everything the matching looks at for one person: each payment, cost and claim, the documents they keep, and what is already linked or refused. */
async function load(db: Tx, key: string | null, personId: string) {
  const sources = await db.select({ id: incomeSources.id, name: incomeSources.name }).from(incomeSources).where(and(eq(incomeSources.personId, personId), isNull(incomeSources.removedAt)))
  const events = sources.length
    ? await db.select().from(incomeEvents).where(and(inArray(incomeEvents.sourceId, sources.map(s => s.id)), inArray(incomeEvents.kind, ['paid', 'cost'])))
    : []
  const claimed = await db.select({ id: claims.id, year: claims.year, amountSen: claims.amountSen, note: claims.note }).from(claims).where(eq(claims.personId, personId))
  // A document in the bin, or one that is damaged, proves nothing.
  const kept = await db.select({
    id: documents.id, kind: documents.kind, totalSen: documents.totalSen, date: documents.documentDate, year: documents.year, vendor: documents.vendor,
    fileName: documents.fileName, readText: documents.readText,
  }).from(documents).where(and(eq(documents.personId, personId), isNull(documents.binnedAt), isNull(documents.damagedAt)))
  const ids = kept.map(d => d.id)
  const links = ids.length ? await db.select().from(documentLinks).where(inArray(documentLinks.documentId, ids)) : []
  const refusals = ids.length ? await db.select().from(documentRefusals).where(inArray(documentRefusals.documentId, ids)) : []
  const nameOf = new Map(sources.map(s => [s.id, s.name]))

  const eventDocs = new Map<string, { documentId: string, auto: boolean }[]>()
  const claimDocs = new Map<string, { documentId: string, auto: boolean }[]>()
  const add = (map: typeof eventDocs, id: string, documentId: string, auto: boolean): void => { map.set(id, [...map.get(id) ?? [], { documentId, auto }]) }
  for (const e of events) if (e.documentId && ids.includes(e.documentId)) add(eventDocs, e.id, e.documentId, false)
  for (const l of links) {
    if (l.eventId) add(eventDocs, l.eventId, l.documentId, l.auto)
    if (l.claimId) add(claimDocs, l.claimId, l.documentId, l.auto)
  }
  const bareEvents = events.filter(e => !eventDocs.has(e.id))
  const bareClaims = claimed.filter(c => !claimDocs.has(c.id))
  const figures: Figure[] = [
    ...bareEvents.map((e): Figure => ({ id: e.id, kind: e.kind === 'cost' ? 'cost' : 'paid', amountSen: e.amountSen, date: e.date, year: yearOf(e.date), label: e.label, names: [nameOf.get(e.sourceId) ?? ''] })),
    ...bareClaims.map((c): Figure => ({ id: c.id, kind: 'claim', amountSen: c.amountSen, date: null, year: c.year, label: c.note, names: [] })),
  ]
  // The text inside is long and encrypted, so it is opened only for a document whose amount some figure is waiting for.
  const amounts = new Set(figures.map(f => f.amountSen))
  const textOf = (d: typeof kept[number]): string => [d.fileName, key && d.readText && d.totalSen !== null && amounts.has(d.totalSen) ? decryptText(d.readText, key) : ''].join(' ')
  const usedForEvent = new Set([...eventDocs.values()].flat().map(l => l.documentId))
  const usedForClaim = new Set(links.flatMap(l => l.claimId ? [l.documentId] : []))
  const papers = kept.map((d): Paper => ({ id: d.id, kind: d.kind, totalSen: d.totalSen, date: d.date, year: d.year, vendor: d.vendor, text: textOf(d), used: usedForEvent.has(d.id) }))
  const refused = new Set(refusals.flatMap(r => r.eventId ?? r.claimId ? [`${r.eventId ?? r.claimId} ${r.documentId}`] : []))
  const matches = new Map([
    ...matchProof(figures.filter(f => f.kind !== 'claim'), papers, refused),
    // A receipt that already has a claim is that claim's: offering it to a second one would count one bill twice.
    ...matchProof(figures.filter(f => f.kind === 'claim'), papers.filter(p => !usedForClaim.has(p.id)).map(p => ({ ...p, used: false })), refused),
  ])
  return { sources, events, claimed, kept, links, eventDocs, claimDocs, bareEvents, bareClaims, matches }
}

/** How many figures have a document, how many have none, how many of those have one offered, and how many links the matching has made. Counts only. */
export interface ProofCounts { paymentsWith: number, paymentsWithout: number, claimsWith: number, claimsWithout: number, possible: number, automatic: number }

async function countsOf(db: Tx, key: string | null, personId: string): Promise<ProofCounts> {
  const { events, claimed, bareEvents, bareClaims, matches, links } = await load(db, key, personId)
  return {
    paymentsWith: events.length - bareEvents.length, paymentsWithout: bareEvents.length,
    claimsWith: claimed.length - bareClaims.length, claimsWithout: bareClaims.length,
    possible: [...matches.values()].filter(m => !m.auto && m.possible.length).length,
    automatic: links.filter(l => l.auto).length,
  }
}

/**
 * Links each payment, cost and claim that has no document to the one document that is certainly its proof, when there is exactly one.
 * Anything less certain is left for the person. Running it again links nothing more, and it never redoes a link the person took off.
 * A link is evidence only: no amount, total or tax changes. Returns how many links it made.
 */
export async function matchProofs(db: Db, key: string | null, personId: string): Promise<number> {
  return db.transaction(async (tx) => {
    // Two runs for one person wait for each other, so neither links what the other just did.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`proof ${personId}`}, 0))`)
    const { matches, bareEvents } = await load(tx, key, personId)
    const isEvent = new Set(bareEvents.map(e => e.id))
    const rows = [...matches].flatMap(([id, m]) => m.auto ? [{ documentId: m.auto, auto: true, ...(isEvent.has(id) ? { eventId: id } : { claimId: id }) }] : [])
    if (!rows.length) return 0
    return (await tx.insert(documentLinks).values(rows).onConflictDoNothing().returning({ id: documentLinks.id })).length
  })
}

/** Everyone who has figures of their own. */
export const taxpayerIds = async (db: Tx): Promise<string[]> => (await db.select({ id: people.id }).from(people).where(eq(people.role, 'taxpayer'))).map(p => p.id)

/** The same for everyone, as the server starts. Returns counts only, before and after, for the log: nothing a document or a person says. */
export async function matchEveryone(db: Db, key: string | null): Promise<{ before: ProofCounts, after: ProofCounts, linked: number }> {
  const everyone = await taxpayerIds(db)
  const total = async (): Promise<ProofCounts> => {
    const sum: ProofCounts = { paymentsWith: 0, paymentsWithout: 0, claimsWith: 0, claimsWithout: 0, possible: 0, automatic: 0 }
    for (const id of everyone) {
      const one = await countsOf(db, key, id)
      sum.paymentsWith += one.paymentsWith
      sum.paymentsWithout += one.paymentsWithout
      sum.claimsWith += one.claimsWith
      sum.claimsWithout += one.claimsWithout
      sum.possible += one.possible
      sum.automatic += one.automatic
    }
    return sum
  }
  const before = await total()
  let linked = 0
  for (const id of everyone) linked += await matchProofs(db, key, id)
  return { before, after: await total(), linked }
}

/**
 * For one year: the documents that support each payment, cost and claim, and the ones that may. An income is listed too, by its ID,
 * with the documents filed under the year that prove it in general, such as its EA form. Nothing is written here.
 */
export async function proofIn(db: Tx, key: string | null, personId: string, year: number): Promise<Record<string, FigureProof>> {
  const { events, claimed, kept, links, eventDocs, claimDocs, matches } = await load(db, key, personId)
  const byId = new Map(kept.map(d => [d.id, d]))
  const named = (id: string, auto = false): ProofDocument[] => {
    const d = byId.get(id)
    return d ? [{ id, title: d.vendor ?? d.fileName, date: d.date, totalSen: d.totalSen, auto }] : []
  }
  const of = (id: string, linked: Map<string, { documentId: string, auto: boolean }[]>): FigureProof => ({
    documents: (linked.get(id) ?? []).flatMap(l => named(l.documentId, l.auto)),
    possible: (matches.get(id)?.possible ?? []).flatMap(p => named(p)),
  })
  const general = new Map<string, ProofDocument[]>()
  for (const l of links) if (l.sourceId && byId.get(l.documentId)?.year === year) general.set(l.sourceId, [...general.get(l.sourceId) ?? [], ...named(l.documentId)])
  return Object.fromEntries([
    ...events.filter(e => yearOf(e.date) === year).map(e => [e.id, of(e.id, eventDocs)] as const),
    ...claimed.filter(c => c.year === year).map(c => [c.id, of(c.id, claimDocs)] as const),
    ...[...general].map(([id, found]) => [id, { documents: found, possible: [] }] as const),
  ])
}
