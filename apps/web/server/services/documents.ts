import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { findRelief } from '@relio/tax-rules'
import { and, desc, eq, inArray, isNotNull, isNull, lt, ne, notExists, notInArray, or, sql } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { claims, deletionLog, documentDistinct, documentLinks, documentPay, documentReadings, documents, holds, incomeEvents, incomeSources, transfers, type TransferWhat, type TypedField } from '../../db/schema'
import { BIN_AT_ONCE, copiesOf, pairOf } from '../../shared/duplicates'
import { TAX_OFFICE, issuerKey, issuerNames } from '../../shared/issuer'
import type { Reading } from '../../shared/read-problems'
import { roleOf, type RecordRole } from '../../shared/records'
import { sniff, type DocumentMime } from '../lib/sniff'
import { decryptBytes, decryptText, encryptBytes, encryptText } from '../utils/encryption'
import { found, refuse, todayInMalaysia, type Tx } from './common'
import { checkClaim } from './claims'
import { getTaxpayer } from './people'
import { otherClaimNames, rulesIn } from './rules'

export const MAX_BYTES = 25 * 1024 * 1024
export const BIN_DAYS = 30
const DAY = 86_400_000
/** A backup that died leaves its marker behind. After this long it is ignored. */
const BACKUP_STALE_MS = 6 * 3_600_000

export interface Vault {
  dir: string
  key: string
  /** Present while a backup is copying files. */
  backupRunningFile: string
}

type Row = typeof documents.$inferSelect
const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const pathOf = (vault: Vault, sha256: string): string => join(vault.dir, sha256)

/** Adding and deleting the same file never overlap, so a new upload cannot lose its bytes to a purge. */
const lockFile = (tx: Tx, sha256: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${sha256}, 0))`)

export interface NewDocument { personId: string, year: number, fileName: string, bytes: Buffer }

/** A copy may already be filed under another person or year, so this says where the document is. */
export interface SavedDocument { id: string, duplicate: boolean, personId: string, year: number, fromBin: boolean }

export async function saveDocument(db: Db, vault: Vault, input: NewDocument): Promise<SavedDocument> {
  const mime = sniff(input.bytes)
  if (!mime) throw refuse('Choose a photo or PDF. Other files cannot be kept here.', 415)
  if (input.bytes.length > MAX_BYTES) throw refuse('This file is larger than 25 MB.', 413)
  await getTaxpayer(db, input.personId)
  const sha256 = hashOf(input.bytes)
  await mkdir(vault.dir, { recursive: true, mode: 0o700 })
  const temporary = join(vault.dir, `${randomUUID()}.partial`)
  try {
    return await db.transaction(async (tx) => {
      await lockFile(tx, sha256)
      const [known] = await tx.select().from(documents).where(eq(documents.sha256, sha256))
      if (!known || !(await readIntact(vault, sha256))) {
        await writeFile(temporary, encryptBytes(input.bytes, vault.key), { mode: 0o600, flush: true })
        await rename(temporary, pathOf(vault, sha256))
      }
      await tx.delete(deletionLog).where(eq(deletionLog.sha256, sha256))
      if (known) {
        await tx.update(documents).set({ binnedAt: null, damagedAt: null }).where(eq(documents.id, known.id))
        return { id: known.id, duplicate: true, personId: known.personId, year: known.year, fromBin: known.binnedAt !== null }
      }
      const [row] = await tx.insert(documents).values({
        personId: input.personId, year: input.year, sha256, mime, sizeBytes: input.bytes.length,
        fileName: input.fileName.slice(0, 200) || 'Document',
      }).returning({ id: documents.id })
      return { id: found(row, 'document').id, duplicate: false, personId: input.personId, year: input.year, fromBin: false }
    })
  }
  finally {
    await rm(temporary, { force: true })
  }
}

async function getRow(db: Db, id: string): Promise<Row> {
  const [row] = await db.select().from(documents).where(eq(documents.id, id))
  return found(row, 'document')
}

async function readIntact(vault: Vault, sha256: string): Promise<Buffer | null> {
  try {
    const bytes = decryptBytes(await readFile(pathOf(vault, sha256)), vault.key)
    return hashOf(bytes) === sha256 ? bytes : null
  }
  catch {
    return null
  }
}

export async function openDocument(db: Db, vault: Vault, id: string): Promise<{ bytes: Buffer, mime: DocumentMime, fileName: string }> {
  const row = await getRow(db, id)
  const bytes = await readIntact(vault, row.sha256)
  if (!bytes) throw refuse(`"${row.fileName}" is damaged or missing. Add the same file again, or restore a backup.`, 409)
  return { bytes, mime: sniff(bytes) ?? 'application/pdf', fileName: row.fileName }
}

export interface DocumentPatch {
  year?: number
  kind?: Row['kind']
  vendor?: string | null
  documentDate?: string | null
  totalSen?: number | null
  readText?: string | null
  invoiceUrl?: string | null
  reference?: string | null
}

/** Holds the row until the transaction ends, so what is read here is still true when it is written. */
export async function lockDocument(tx: Tx, id: string): Promise<Row> {
  const [row] = await tx.select().from(documents).where(eq(documents.id, id)).for('update')
  return found(row, 'document')
}

export async function updateDocument(db: Tx, vault: Vault, id: string, patch: DocumentPatch): Promise<void> {
  const { readText, ...rest } = patch
  const rows = await db.update(documents).set({
    ...rest, ...(readText === undefined ? {} : { readText: readText === null ? null : encryptText(readText, vault.key) }),
  }).where(eq(documents.id, id)).returning({ id: documents.id })
  found(rows[0], 'document')
}

export type DocumentDetails = Pick<DocumentPatch, 'year' | 'kind' | TypedField> & { personId?: string }

/** Saves what a person typed. */
export async function saveDetails(db: Db, vault: Vault, id: string, details: DocumentDetails): Promise<void> {
  const { personId, ...patch } = details
  if (personId) await getTaxpayer(db, personId)
  await db.transaction(async (tx) => {
    const row = await lockDocument(tx, id)
    const typed = new Set(row.typedFields)
    for (const field of ['vendor', 'documentDate', 'totalSen', 'year'] as const) {
      if (patch[field] === undefined) continue
      // An emptied box is a gap, which a reading may fill.
      if (patch[field] === null) typed.delete(field)
      else typed.add(field)
    }
    if (personId && personId !== row.personId) await detach(tx, id)
    // What a reading said about it as a payslip no longer holds once it is something else.
    if (patch.kind !== undefined && patch.kind !== row.kind) await tx.delete(documentReadings).where(and(eq(documentReadings.documentId, id), inArray(documentReadings.problem, ['notPayslip', 'left', 'missing'])))
    await tx.update(documents).set({ ...patch, ...(personId ? { personId } : {}), typedFields: [...typed] }).where(eq(documents.id, id))
    if (row.kind === 'transfer') await followTransfer(tx, id, { ...row, ...patch }, !!personId && personId !== row.personId)
  })
}

/**
 * Keeps a payment that was accepted from a notice of money received true to the notice: a corrected amount or day is the payment's too.
 * Once the document is no longer money received, has no amount or day left, or is someone else's, the payment is taken away and it waits again.
 */
async function followTransfer(tx: Tx, id: string, now: Pick<Row, 'kind' | 'totalSen' | 'documentDate'>, moved: boolean): Promise<void> {
  if (now.kind === 'transfer' && now.totalSen && now.documentDate && !moved) {
    await tx.update(incomeEvents).set({ amountSen: now.totalSen, date: now.documentDate }).where(eq(incomeEvents.documentId, id))
    return
  }
  const [paid] = await tx.select({ id: incomeEvents.id }).from(incomeEvents).where(eq(incomeEvents.documentId, id))
  if (now.kind === 'transfer' && !moved && !paid) return
  await tx.delete(incomeEvents).where(eq(incomeEvents.documentId, id))
  await tx.delete(documentLinks).where(and(eq(documentLinks.documentId, id), isNotNull(documentLinks.sourceId)))
  await tx.update(transfers).set({ what: null, sourceId: null, decidedAt: null }).where(eq(transfers.documentId, id))
}

/** Claims and income belong to one person, so a document that moves to another leaves them behind. */
async function detach(tx: Tx, id: string): Promise<void> {
  const linked = tx.select({ id: documentLinks.claimId }).from(documentLinks).where(eq(documentLinks.documentId, id))
  await tx.delete(claims).where(and(eq(claims.status, 'suggested'), inArray(claims.id, linked)))
  await tx.delete(documentLinks).where(eq(documentLinks.documentId, id))
}

async function sameOwner(tx: Tx, documentId: string, owner: { personId: string }): Promise<void> {
  if ((await lockDocument(tx, documentId)).personId !== owner.personId) throw refuse('This document belongs to someone else in your household.')
}

export async function linkToClaim(db: Tx, documentId: string, claimId: string): Promise<void> {
  const [claim] = await db.select({ personId: claims.personId }).from(claims).where(eq(claims.id, claimId))
  await sameOwner(db, documentId, found(claim, 'claim'))
  await db.insert(documentLinks).values({ documentId, claimId }).onConflictDoNothing()
  await db.update(documents).set({ kind: 'receipt' }).where(eq(documents.id, documentId))
}

/**
 * Uses a document as proof for an income. A payslip or an EA form is one employer's, so it is proof for one income at a time:
 * attached to two jobs, a payslip would be counted in both. Giving one to an income takes it off any other, and returns the incomes
 * it was taken off. Any other document can prove several.
 */
export async function linkToSource(db: Tx, documentId: string, sourceId: string): Promise<string[]> {
  const [source] = await db.select({ personId: incomeSources.personId }).from(incomeSources).where(and(eq(incomeSources.id, sourceId), isNull(incomeSources.removedAt)))
  await sameOwner(db, documentId, found(source, 'income'))
  const [pay] = await db.select({ form: documentPay.form }).from(documentPay).where(eq(documentPay.documentId, documentId))
  const replaced = pay && pay.form !== 'other'
    ? await db.delete(documentLinks).where(and(eq(documentLinks.documentId, documentId), isNotNull(documentLinks.sourceId), ne(documentLinks.sourceId, sourceId))).returning({ sourceId: documentLinks.sourceId })
    : []
  await db.insert(documentLinks).values({ documentId, sourceId }).onConflictDoNothing()
  await db.update(documents).set({ kind: 'income' }).where(eq(documents.id, documentId))
  return replaced.flatMap(r => r.sourceId ?? [])
}

export interface DocumentFilter {
  personId: string, year?: number, search?: string, binned?: boolean
  /** Only these documents, when given. */
  ids?: readonly string[]
}

export interface DocumentItem {
  id: string
  year: number
  fileName: string
  mime: string
  kind: Row['kind']
  vendor: string | null
  documentDate: string | null
  totalSen: number | null
  invoiceUrl: string | null
  receivedOn: string
  binnedAt: string | null
  damaged: boolean
  claims: { id: string, code: string, status: 'suggested' | 'confirmed' }[]
  sources: { id: string, name: string }[]
  /**
   * Exactly what it supports on the income side: an income in general, or one payment or cost of it. `auto`: the matching linked it.
   * `added`: the payment was added from this notice of money received, so taking the proof off takes the payment away too.
   */
  supports: Support[]
  /** The figures last read from a payslip or EA form. Null for anything that is not income. */
  pay: Omit<typeof documentPay.$inferSelect, 'documentId' | 'readAt'> | null
  /** How the last reading failed, when it did: the kind of failure and the day, never anything the document says. Null for one that was read, or never tried. */
  reading: Reading | null
  /** For a notice of money received: what else it says, and what the person accepted it as. Null for anything else. */
  transfer: { reference: string | null, accountLast4: string | null, what: TransferWhat | null, sourceId: string | null } | null
  /** What it is to the person: what it proves, or what it still needs from them. */
  role: RecordRole
  /** The reliefs its claims are under, each once, as the year's rules name them. */
  reliefs: { code: string, name: string }[]
  /** Who it is from. One key however the name is spelled, shown the way most of the listed documents spell it. */
  issuer: { key: string, name: string } | null
  /**
   * Every other copy of the same bill among the person's documents: the ones this looks like, and the ones tied to it through those
   * that can still be this bill. Never one the person said is different from this, one dated more than seven days from it, or one
   * from another issuer. Each document has its own list. Empty in the bin.
   * They are looked for among everything the person keeps: one filed under another year, or one a search left out of the list, is named too.
   */
  duplicateOf: string[]
}

export interface Support {
  sourceId: string, sourceName: string
  event: { id: string, kind: 'paid' | 'cost' | 'rate' | 'bonus', date: string, amountSen: number, label: string | null } | null
  auto: boolean, added: boolean
}

const plainMoney = new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export const listDocuments = (db: Tx, vault: Vault, filter: DocumentFilter): Promise<DocumentItem[]> => list(db, vault, filter)

/** These documents of a person, whatever year each is filed under, as Records lists them. */
export const documentsById = (db: Tx, personId: string, ids: readonly string[]): Promise<DocumentItem[]> => ids.length ? list(db, null, { personId, ids }) : Promise.resolve([])

/** One year of a person's documents as Records lists them. Nothing is searched, so nothing is decrypted. */
export const documentsIn = (db: Tx, personId: string, year: number): Promise<DocumentItem[]> => list(db, null, { personId, year })

/** One document wherever it is filed, in the bin too, with whose it is. Null when there is no such document. */
export async function findDocument(db: Tx, id: string): Promise<DocumentFound | null> {
  const [row] = await db.select({ personId: documents.personId, binnedAt: documents.binnedAt }).from(documents).where(eq(documents.id, id))
  if (!row) return null
  const [item] = await list(db, null, { personId: row.personId, binned: row.binnedAt !== null, ids: [id] })
  return item ? { personId: row.personId, item } : null
}
export interface DocumentFound { personId: string, item: DocumentItem }

/** What a list shows of a document. The text read from inside it is encrypted and long, so it is fetched apart, and only for a search. */
const listedColumns = {
  id: documents.id, year: documents.year, fileName: documents.fileName, mime: documents.mime, kind: documents.kind, vendor: documents.vendor,
  documentDate: documents.documentDate, totalSen: documents.totalSen, invoiceUrl: documents.invoiceUrl, receivedAt: documents.receivedAt,
  binnedAt: documents.binnedAt, damagedAt: documents.damagedAt, reference: documents.reference,
}
type Listed = Pick<Row, keyof typeof listedColumns>

async function list(db: Tx, vault: Vault | null, filter: DocumentFilter): Promise<DocumentItem[]> {
  // Everything the person keeps, whatever is asked for: a copy is looked for among all of it, not only among what is listed.
  const kept: Listed[] = await db.select(listedColumns).from(documents).where(and(
    eq(documents.personId, filter.personId),
    filter.binned ? isNotNull(documents.binnedAt) : isNull(documents.binnedAt),
  )).orderBy(desc(sql`coalesce(${documents.documentDate}, (${documents.receivedAt} at time zone 'Asia/Kuala_Lumpur')::date)`), desc(documents.receivedAt), desc(documents.id))
  const words = vault ? filter.search?.toLowerCase().split(/\s+/).filter(Boolean) ?? [] : []
  const rows = kept.filter(r => (filter.year === undefined || r.year === filter.year) && (!filter.ids || filter.ids.includes(r.id)))
  if (!rows.length) return []
  const links = await db.select({
    documentId: documentLinks.documentId, claimId: claims.id, code: claims.code, status: claims.status,
    sourceId: incomeSources.id, sourceName: incomeSources.name, eventId: documentLinks.eventId, auto: documentLinks.auto,
  }).from(documentLinks).leftJoin(claims, eq(claims.id, documentLinks.claimId)).leftJoin(incomeSources, and(eq(incomeSources.id, documentLinks.sourceId), isNull(incomeSources.removedAt)))
    .where(inArray(documentLinks.documentId, rows.map(r => r.id)))
  // The payments and costs it is proof for, and the payment that was added from it when it is a notice of money received.
  const eventIds = links.flatMap(l => l.eventId ?? [])
  const figures = await db.select({
    id: incomeEvents.id, kind: incomeEvents.kind, date: incomeEvents.date, amountSen: incomeEvents.amountSen, label: incomeEvents.label,
    documentId: incomeEvents.documentId, sourceId: incomeSources.id, sourceName: incomeSources.name,
  }).from(incomeEvents).innerJoin(incomeSources, and(eq(incomeSources.id, incomeEvents.sourceId), isNull(incomeSources.removedAt)))
    .where(or(inArray(incomeEvents.documentId, rows.map(r => r.id)), ...(eventIds.length ? [inArray(incomeEvents.id, eventIds)] : [])))
  const supportOf = (figure: typeof figures[number], auto: boolean, added: boolean): Support => ({
    sourceId: figure.sourceId, sourceName: figure.sourceName, auto, added,
    event: { id: figure.id, kind: figure.kind, date: figure.date, amountSen: figure.amountSen, label: figure.label },
  })
  const payOf = new Map((await db.select().from(documentPay).where(inArray(documentPay.documentId, kept.filter(r => r.kind === 'income').map(r => r.id))))
    .map(({ documentId, readAt: _, ...figures }) => [documentId, figures]))
  const readingOf = new Map((await db.select().from(documentReadings).where(inArray(documentReadings.documentId, rows.map(r => r.id))))
    .map(({ documentId, problem, detail, triedAt }): [string, Reading] => [documentId, { problem, detail, triedOn: todayInMalaysia(triedAt) }]))
  const received = kept.filter(r => r.kind === 'transfer').map(r => r.id)
  const transferOf = new Map((received.length ? await db.select().from(transfers).where(inArray(transfers.documentId, received)) : [])
    // One whose income was removed since is waiting again.
    .map(({ documentId, reference, accountLast4, what, sourceId }) => [documentId, { reference, accountLast4, ...(what !== null && what !== 'none' && sourceId === null ? { what: null, sourceId: null } : { what, sourceId }) }]))
  const rulesOf = new Map(await Promise.all([...new Set(rows.map(r => r.year))].map(async year => [year, await rulesIn(db, year)] as const)))
  const reliefName = (year: number, code: string): string => {
    const rules = rulesOf.get(year)
    return (rules && findRelief(rules, code)?.name) ?? otherClaimNames[code] ?? code
  }
  const from = (r: Listed): string | null => r.vendor ?? payOf.get(r.id)?.employer ?? null
  const issuers = issuerNames(rows.map(from))
  /** What a row shows besides its own text: the reliefs and income it proves, and its amount with and without commas. */
  const shown = (r: Listed): (string | null)[] => [
    ...links.filter(l => l.documentId === r.id).flatMap(l => [l.sourceName, l.code ? reliefName(r.year, l.code) : null]),
    ...(r.totalSen === null ? [] : [plainMoney.format(r.totalSen / 100), (r.totalSen / 100).toFixed(2)]),
  ]
  // A word has no space in it, so it is found in one of these texts or in none: the text inside is read only for the words still missing.
  const missing = new Map(words.length
    ? rows.map((r) => {
        const text = [r.fileName, r.vendor, ...shown(r)].join(' ').toLowerCase()
        return [r.id, words.filter(w => !text.includes(w))] as const
      })
    : [])
  const unsettled = [...missing].flatMap(([id, left]) => (left.length ? [id] : []))
  const inside = new Map(vault && unsettled.length
    ? (await db.select({ id: documents.id, readText: documents.readText }).from(documents).where(and(inArray(documents.id, unsettled), isNotNull(documents.readText))))
        .map(r => [r.id, r.readText ? decryptText(r.readText, vault.key).toLowerCase() : ''] as const)
    : [])
  const matching = rows.filter(r => (missing.get(r.id) ?? []).every(w => inside.get(r.id)?.includes(w)))
  const listed = matching.map((r) => {
    const own = links.filter(l => l.documentId === r.id)
    const key = issuerKey(from(r))
    const item = {
      id: r.id, year: r.year, fileName: r.fileName, mime: r.mime, kind: r.kind, vendor: r.vendor, documentDate: r.documentDate,
      totalSen: r.totalSen, invoiceUrl: r.invoiceUrl, receivedOn: todayInMalaysia(r.receivedAt),
      binnedAt: r.binnedAt?.toISOString() ?? null, damaged: r.damagedAt !== null,
      claims: own.flatMap(l => (l.claimId && l.code && l.status ? [{ id: l.claimId, code: l.code, status: l.status }] : [])),
      sources: own.flatMap(l => (l.sourceId && l.sourceName ? [{ id: l.sourceId, name: l.sourceName }] : [])),
      supports: [
        ...own.flatMap((l): Support[] => l.sourceId && l.sourceName && !l.eventId ? [{ sourceId: l.sourceId, sourceName: l.sourceName, event: null, auto: false, added: false }] : []),
        ...own.flatMap(l => figures.filter(f => f.id === l.eventId).map(f => supportOf(f, l.auto, false))),
        ...figures.filter(f => f.documentId === r.id).map(f => supportOf(f, false, true)),
      ],
      pay: payOf.get(r.id) ?? null,
      reading: readingOf.get(r.id) ?? null,
      transfer: r.kind === 'transfer' ? transferOf.get(r.id) ?? { reference: null, accountLast4: null, what: null, sourceId: null } : null,
      issuer: key ? { key, name: issuers.get(key) ?? key } : null,
    }
    return { ...item, role: roleOf(item), reliefs: [...new Set(item.claims.map(c => c.code))].map(code => ({ code, name: reliefName(r.year, code) })) }
  })
  // What is in the bin is on its way out, so it is nobody's duplicate.
  if (filter.binned) return listed.map(item => ({ ...item, duplicateOf: [] }))
  // Compared before the year and the search narrow the list. The same bill filed under two years would be claimed twice just the same,
  // and a search must not hide the notice of a document it finds. Confirming a claim asks this same list, so the two never disagree.
  const different = await db.select({ a: documentDistinct.a, b: documentDistinct.b }).from(documentDistinct)
    .innerJoin(documents, eq(documents.id, documentDistinct.a)).where(eq(documents.personId, filter.personId))
  // What each receipt's claims split its total into: two policies from one insurer can cost the same in all.
  const claimed = new Map<string, number[]>()
  const receipts = kept.filter(r => r.kind === 'receipt').map(r => r.id)
  const amounts = receipts.length
    ? await db.select({ documentId: documentLinks.documentId, amountSen: claims.amountSen }).from(documentLinks)
        .innerJoin(claims, eq(claims.id, documentLinks.claimId)).where(inArray(documentLinks.documentId, receipts))
    : []
  for (const { documentId, amountSen } of amounts) claimed.set(documentId, [...claimed.get(documentId) ?? [], amountSen])
  const copies = copiesOf(kept.map((r) => {
    const key = issuerKey(from(r))
    // The number that names one paper: a receipt's own, or the reference on a notice of money received.
    const reference = r.kind === 'receipt' ? r.reference : transferOf.get(r.id)?.reference ?? null
    return { id: r.id, kind: r.kind, documentDate: r.documentDate, totalSen: r.totalSen, issuer: key ? { key } : null, pay: payOf.get(r.id) ?? null, reference, claimed: claimed.get(r.id) ?? [] }
  }), different.map(({ a, b }) => [a, b] as const))
  return listed.map(item => ({ ...item, duplicateOf: copies.get(item.id) ?? [] }))
}

/**
 * Which of these documents look like another one kept twice. Each is held against everything the person keeps, whatever year it is
 * filed under, exactly as Records lists it. What is in the bin, or another person's, is never one.
 */
export async function keptTwice(db: Tx, personId: string, documentIds: readonly string[]): Promise<Set<string>> {
  if (!documentIds.length) return new Set()
  return new Set((await list(db, null, { personId, ids: documentIds })).filter(item => item.duplicateOf.length).map(item => item.id))
}

/** Added, but nobody has said what they are. What the tax office sent says so itself. */
export async function unsortedDocuments(db: Db, personId: string, year: number) {
  const rows = await db.select({ id: documents.id, fileName: documents.fileName, vendor: documents.vendor, totalSen: documents.totalSen, damagedAt: documents.damagedAt }).from(documents)
    .where(and(eq(documents.personId, personId), eq(documents.year, year), isNull(documents.kind), isNull(documents.binnedAt)))
    .orderBy(documents.receivedAt)
  return rows.filter(r => issuerKey(r.vendor) !== TAX_OFFICE).map(({ damagedAt, ...row }) => ({ ...row, damaged: damagedAt !== null }))
}

export async function binDocument(db: Db, id: string): Promise<void> {
  const rows = await db.update(documents).set({ binnedAt: new Date() }).where(eq(documents.id, id)).returning({ id: documents.id })
  found(rows[0], 'document')
}

/** Undoes adding documents: into the bin, along with what was only suggested because of them. */
export async function takeBackDocuments(tx: Tx, ids: string[]): Promise<void> {
  if (!ids.length) return
  const linked = tx.select({ id: documentLinks.claimId }).from(documentLinks).where(inArray(documentLinks.documentId, ids))
  await tx.delete(claims).where(and(eq(claims.status, 'suggested'), inArray(claims.id, linked)))
  // Money received that was accepted from them goes back too: the payments it became, the proof it was attached as, and the answer itself.
  const received = (await tx.select({ id: transfers.documentId }).from(transfers).where(inArray(transfers.documentId, ids))).map(t => t.id)
  if (received.length) {
    await tx.delete(incomeEvents).where(inArray(incomeEvents.documentId, received))
    await tx.delete(documentLinks).where(and(inArray(documentLinks.documentId, received), isNotNull(documentLinks.sourceId)))
    await tx.update(transfers).set({ what: null, sourceId: null, decidedAt: null }).where(inArray(transfers.documentId, received))
  }
  await tx.update(documents).set({ binnedAt: new Date() }).where(inArray(documents.id, ids))
}

/** These rows, held in one order so two windows cannot wait on each other. Refuses documents that are not all one person's. */
async function lockAll(tx: Tx, ids: readonly string[]): Promise<Map<string, Row>> {
  const rows = new Map<string, Row>()
  for (const id of [...new Set(ids)].sort()) rows.set(id, await lockDocument(tx, id))
  if (new Set([...rows.values()].map(row => row.personId)).size > 1) throw refuse('This document belongs to someone else in your household.')
  return rows
}

/**
 * A suggested claim as the page holds it, to hand back if the person changes their mind. `documentIds` is the binned copies it was on.
 * Left out, it was on the one copy being restored.
 */
export type TakenClaim = Omit<typeof claims.$inferSelect, 'createdAt' | 'status'> & { status: 'suggested', createdAt: string, documentIds?: string[] }

/** What settling a possible duplicate moved to the bin, to hand back if the person changes their mind. */
export interface BinnedCopies { claims: TakenClaim[], binned: string[] }

/**
 * Settles a possible duplicate: these copies go to the bin, all or none, because the other one is kept. Each must still be a copy of
 * the kept one as Records lists it, whatever the page that asked was showing, and no more go in one press than the notice lets anyone tick.
 * Only the copies named go: the kept one's other copies stay as they are.
 * The claims only suggested because of these copies go with them, and are returned so that it can be undone. A claim the kept copy,
 * or any other document, also proves stays. `binned` is the copies this moved: one already in the bin is not this step's to bring back.
 */
export async function binDuplicate(db: Db, id: string | readonly string[], keptId: string): Promise<BinnedCopies> {
  const ids = [...new Set(typeof id === 'string' ? [id] : id)]
  if (ids.includes(keptId)) throw refuse('A document cannot be compared with itself.')
  // The notice lets no more be ticked. Anything larger was not chosen there.
  if (ids.length > BIN_AT_ONCE) throw refuse(`At most ${BIN_AT_ONCE} copies go to the bin in one press. Choose fewer, then do the rest.`)
  return db.transaction(async (tx) => {
    const rows = await lockAll(tx, [...ids, keptId])
    const going = ids.filter(one => !rows.get(one)?.binnedAt)
    if (!going.length) return { claims: [], binned: [] }
    if (rows.get(keptId)?.binnedAt) throw refuse('The other copy is in the bin, so this one stays. Restore the other copy first if it is the one to keep.', 409)
    // The page may be behind: in another window the person said one is different, or corrected a total. A list that was made up is caught here too.
    const [kept] = await list(tx, null, { personId: found(rows.get(keptId), 'document').personId, ids: [keptId] })
    if (going.some(one => !kept?.duplicateOf.includes(one))) throw refuse('These are no longer copies of each other. Reopen the document.', 409)
    const linked = await tx.select({ id: claims.id, status: claims.status, documentId: documentLinks.documentId }).from(documentLinks).innerJoin(claims, eq(claims.id, documentLinks.claimId))
      .where(inArray(documentLinks.documentId, going))
    if (linked.some(c => c.status === 'confirmed')) throw refuse('This copy is used for a claim you confirmed, so it stays. Remove the claim first, or keep both copies.', 409)
    const elsewhere = tx.select({ id: documentLinks.id }).from(documentLinks)
      .where(and(eq(documentLinks.claimId, claims.id), notInArray(documentLinks.documentId, going)))
    const gone = linked.length
      ? await tx.delete(claims).where(and(inArray(claims.id, linked.map(c => c.id)), eq(claims.status, 'suggested'), notExists(elsewhere))).returning()
      : []
    await tx.update(documents).set({ binnedAt: new Date() }).where(inArray(documents.id, going))
    return {
      claims: gone.map(c => ({ ...c, status: 'suggested' as const, createdAt: c.createdAt.toISOString(), documentIds: linked.filter(l => l.id === c.id).map(l => l.documentId) })),
      binned: going,
    }
  })
}

/**
 * Undoes `binDuplicate`: the copies come back from the bin with the suggestions that went with them. Doing it twice changes nothing more.
 * The list comes back from the page, so nothing in it is taken on trust. Each claim passes what a new claim must, or nothing is put back,
 * except that its relief may have been switched off since: that keeps the claims it has, so this one returns too.
 * It is stored as a suggestion of the documents' owner, and a copy is linked only to a claim this step made: the bin removed no link of
 * a claim that stayed, so one that is already there, this person's or anyone's, is left exactly as it is.
 */
export async function restoreDuplicate(db: Db, id: string | readonly string[], taken: TakenClaim[]): Promise<void> {
  const ids = [...new Set(typeof id === 'string' ? [id] : id)]
  const [first] = ids
  if (!first) return
  const links = taken.flatMap(c => (c.documentIds ?? [first]).map(documentId => ({ documentId, claimId: c.id })))
  if (links.some(link => !ids.includes(link.documentId))) throw refuse('That claim was not on a copy being restored.')
  await db.transaction(async (tx) => {
    const rows = await lockAll(tx, ids)
    const { personId } = found(rows.get(first), 'document')
    if (taken.some(c => c.personId !== personId)) throw refuse('This document belongs to someone else in your household.')
    const back = taken.map(({ documentIds: _, ...c }) => ({ ...c, personId, status: 'suggested' as const, createdAt: new Date(c.createdAt) }))
    // Switching a relief off keeps its claims, so one the bin took comes back even if its relief was switched off since.
    for (const claim of back) await checkClaim(tx, claim, { switchedOff: true })
    await tx.update(documents).set({ binnedAt: null }).where(inArray(documents.id, ids))
    if (!back.length) return
    const made = new Set((await tx.insert(claims).values(back).onConflictDoNothing().returning({ id: claims.id })).map(c => c.id))
    const mine = links.filter(link => made.has(link.claimId))
    if (mine.length) await tx.insert(documentLinks).values(mine).onConflictDoNothing()
  })
}

/** Remembers that two documents which look alike are different bills, so they are not asked about again. */
export async function markDistinct(db: Db, id: string, otherId: string): Promise<void> {
  await setDistinct(db, [{ a: id, b: otherId }], true)
}

/**
 * Remembers, or forgets again, that each of these pairs of documents is two different ones, all in one step: every pair or none.
 * It settles a month with several payslips that may be one read twice. Remembering returns the pairs that were new: a pair the person
 * had already called different, in Records, is not this step's to take back, so its undo is given only what is returned here.
 */
export async function setDistinct(db: Db, pairs: readonly { a: string, b: string }[], different: boolean): Promise<{ a: string, b: string }[]> {
  const named = pairs.map(({ a, b }) => pairOf(a, b))
  if (named.some(({ a, b }) => a === b)) throw refuse('A document cannot be compared with itself.')
  if (!named.length) return []
  return db.transaction(async (tx) => {
    if (!different) {
      for (const { a, b } of named) await tx.delete(documentDistinct).where(and(eq(documentDistinct.a, a), eq(documentDistinct.b, b)))
      return []
    }
    await lockAll(tx, named.flatMap(({ a, b }) => [a, b]))
    return tx.insert(documentDistinct).values(named).onConflictDoNothing().returning()
  })
}

/** Undoes `markDistinct`. */
export async function forgetDistinct(db: Db, id: string, otherId: string): Promise<void> {
  await setDistinct(db, [{ a: id, b: otherId }], false)
}

export async function restoreDocument(db: Db, id: string): Promise<void> {
  const rows = await db.update(documents).set({ binnedAt: null }).where(eq(documents.id, id)).returning({ id: documents.id })
  found(rows[0], 'document')
}

const isHeld = async (tx: Tx, row: Row): Promise<boolean> => {
  const [hold] = await tx.select({ id: holds.id }).from(holds)
    .where(and(eq(holds.personId, row.personId), eq(holds.year, row.year), isNull(holds.releasedAt))).limit(1)
  return hold !== undefined
}

async function backupRunning(vault: Vault, now: Date): Promise<boolean> {
  const marker = await stat(vault.backupRunningFile).catch(() => null)
  return marker !== null && now.getTime() - marker.mtimeMs < BACKUP_STALE_MS
}

/**
 * Removes the file of a deleted document, unless it was added again.
 * The backup writes its marker before it copies the database. With no marker here, a backup that starts later no longer lists this file.
 */
async function removeFile(db: Db, vault: Vault, sha256: string, now: Date): Promise<void> {
  await db.transaction(async (tx) => {
    await lockFile(tx, sha256)
    const [row] = await tx.select({ id: documents.id }).from(documents).where(eq(documents.sha256, sha256))
    if (!row && !await backupRunning(vault, now)) await rm(pathOf(vault, sha256), { force: true })
  })
}

/** Deletes what has been in the bin for 30 days. Returns how many went. */
export async function purgeDocuments(db: Db, vault: Vault, now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - BIN_DAYS * DAY)
  const due = await db.select({ id: documents.id, sha256: documents.sha256 }).from(documents).where(lt(documents.binnedAt, before))
  let purged = 0
  for (const { id, sha256 } of due) {
    if (await backupRunning(vault, now)) break
    const gone = await db.transaction(async (tx) => {
      await lockFile(tx, sha256)
      const [row] = await tx.select().from(documents).where(and(eq(documents.id, id), lt(documents.binnedAt, before))).for('update')
      if (!row || await isHeld(tx, row)) return false
      await tx.insert(deletionLog).values({ sha256, deletedAt: now }).onConflictDoUpdate({ target: deletionLog.sha256, set: { deletedAt: now } })
      await tx.delete(documents).where(eq(documents.id, id))
      return true
    })
    if (!gone) continue
    purged++
    // Only once the deletion is saved. If this fails, the nightly check removes the file.
    await removeFile(db, vault, sha256, now)
  }
  return purged
}

export interface CheckResult { checked: number, damaged: number, unknown: number }

/** Opens every document and compares its hash. Files nobody recorded are counted, not deleted. */
export async function checkDocuments(db: Db, vault: Vault): Promise<CheckResult> {
  const rows = await db.select().from(documents)
  let damaged = 0
  for (const row of rows) {
    const intact = await readIntact(vault, row.sha256) !== null
    if (!intact) damaged++
    if (intact === (row.damagedAt !== null)) {
      await db.update(documents).set({ damagedAt: intact ? null : new Date() }).where(eq(documents.id, row.id))
    }
  }
  const known = new Set(rows.map(r => r.sha256))
  const deleted = new Set((await db.select().from(deletionLog)).map(d => d.sha256))
  let unknown = 0
  for (const name of await readdir(vault.dir).catch(() => [])) {
    if (known.has(name)) continue
    const path = join(vault.dir, name)
    if (deleted.has(name)) await removeFile(db, vault, name, new Date())
    else if (name.endsWith('.partial')) {
      const info = await stat(path).catch(() => null)
      if (info && Date.now() - info.mtimeMs > DAY && !await backupRunning(vault, new Date())) await rm(path, { force: true })
    }
    else if (/^[0-9a-f]{64}$/.test(name)) {
      // An upload may have finished since the list was read.
      const [row] = await db.select({ id: documents.id }).from(documents).where(eq(documents.sha256, name))
      if (!row) unknown++
    }
  }
  return { checked: rows.length, damaged, unknown }
}
