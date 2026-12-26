import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { findRelief } from '@relio/tax-rules'
import { and, desc, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { claims, deletionLog, documentLinks, documentPay, documents, holds, incomeSources, type TypedField } from '../../db/schema'
import { issuerKey, issuerNames } from '../../shared/issuer'
import { roleOf, type RecordRole } from '../../shared/records'
import { sniff, type DocumentMime } from '../lib/sniff'
import { decryptBytes, decryptText, encryptBytes, encryptText } from '../utils/encryption'
import { found, refuse, todayInMalaysia, type Tx } from './common'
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
    await tx.update(documents).set({ ...patch, ...(personId ? { personId } : {}), typedFields: [...typed] }).where(eq(documents.id, id))
  })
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

export async function linkToSource(db: Tx, documentId: string, sourceId: string): Promise<void> {
  const [source] = await db.select({ personId: incomeSources.personId }).from(incomeSources).where(eq(incomeSources.id, sourceId))
  await sameOwner(db, documentId, found(source, 'income'))
  await db.insert(documentLinks).values({ documentId, sourceId }).onConflictDoNothing()
  await db.update(documents).set({ kind: 'income' }).where(eq(documents.id, documentId))
}

export interface DocumentFilter { personId: string, year?: number, search?: string, binned?: boolean }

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
  /** The figures last read from a payslip or EA form. Null for anything that is not income. */
  pay: Omit<typeof documentPay.$inferSelect, 'documentId'> | null
  /** What it is to the person: what it proves, or what it still needs from them. */
  role: RecordRole
  /** The reliefs its claims are under, each once, as the year's rules name them. */
  reliefs: { code: string, name: string }[]
  /** Who it is from. One key however the name is spelled, shown the way most of the listed documents spell it. */
  issuer: { key: string, name: string } | null
}

const plainMoney = new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export async function listDocuments(db: Db, vault: Vault, filter: DocumentFilter): Promise<DocumentItem[]> {
  const rows = await db.select().from(documents).where(and(
    eq(documents.personId, filter.personId),
    filter.year === undefined ? undefined : eq(documents.year, filter.year),
    filter.binned ? isNotNull(documents.binnedAt) : isNull(documents.binnedAt),
  )).orderBy(desc(sql`coalesce(${documents.documentDate}, (${documents.receivedAt} at time zone 'Asia/Kuala_Lumpur')::date)`), desc(documents.receivedAt), desc(documents.id))
  const words = filter.search?.toLowerCase().split(/\s+/).filter(Boolean) ?? []
  if (!rows.length) return []
  const links = await db.select({
    documentId: documentLinks.documentId, claimId: claims.id, code: claims.code, status: claims.status,
    sourceId: incomeSources.id, sourceName: incomeSources.name,
  }).from(documentLinks).leftJoin(claims, eq(claims.id, documentLinks.claimId)).leftJoin(incomeSources, eq(incomeSources.id, documentLinks.sourceId))
    .where(inArray(documentLinks.documentId, rows.map(r => r.id)))
  const payOf = new Map((await db.select().from(documentPay).where(inArray(documentPay.documentId, rows.filter(r => r.kind === 'income').map(r => r.id))))
    .map(({ documentId, ...figures }) => [documentId, figures]))
  const rulesOf = new Map(await Promise.all([...new Set(rows.map(r => r.year))].map(async year => [year, await rulesIn(db, year)] as const)))
  const reliefName = (year: number, code: string): string => {
    const rules = rulesOf.get(year)
    return (rules && findRelief(rules, code)?.name) ?? otherClaimNames[code] ?? code
  }
  const from = (r: Row): string | null => r.vendor ?? payOf.get(r.id)?.employer ?? null
  const issuers = issuerNames(rows.map(from))
  /** What a row shows besides its own text: the reliefs and income it proves, and its amount with and without commas. */
  const shown = (r: Row): (string | null)[] => [
    ...links.filter(l => l.documentId === r.id).flatMap(l => [l.sourceName, l.code ? reliefName(r.year, l.code) : null]),
    ...(r.totalSen === null ? [] : [plainMoney.format(r.totalSen / 100), (r.totalSen / 100).toFixed(2)]),
  ]
  const matching = rows.filter((r) => {
    if (!words.length) return true
    const text = [r.fileName, r.vendor, ...shown(r), r.readText && decryptText(r.readText, vault.key)].join(' ').toLowerCase()
    return words.every(w => text.includes(w))
  })
  return matching.map((r) => {
    const own = links.filter(l => l.documentId === r.id)
    const item = {
      id: r.id, year: r.year, fileName: r.fileName, mime: r.mime, kind: r.kind, vendor: r.vendor, documentDate: r.documentDate,
      totalSen: r.totalSen, invoiceUrl: r.invoiceUrl, receivedOn: todayInMalaysia(r.receivedAt),
      binnedAt: r.binnedAt?.toISOString() ?? null, damaged: r.damagedAt !== null,
      claims: own.flatMap(l => (l.claimId && l.code && l.status ? [{ id: l.claimId, code: l.code, status: l.status }] : [])),
      sources: own.flatMap(l => (l.sourceId && l.sourceName ? [{ id: l.sourceId, name: l.sourceName }] : [])),
      pay: payOf.get(r.id) ?? null,
    }
    const key = issuerKey(from(r))
    return {
      ...item, role: roleOf(item),
      reliefs: [...new Set(item.claims.map(c => c.code))].map(code => ({ code, name: reliefName(r.year, code) })),
      issuer: key ? { key, name: issuers.get(key) ?? key } : null,
    }
  })
}

/** Added, but nobody has said what they are. */
export const unsortedDocuments = (db: Db, personId: string, year: number) =>
  db.select({ id: documents.id, fileName: documents.fileName, vendor: documents.vendor, totalSen: documents.totalSen }).from(documents)
    .where(and(eq(documents.personId, personId), eq(documents.year, year), isNull(documents.kind), isNull(documents.binnedAt)))
    .orderBy(documents.receivedAt)

export async function binDocument(db: Db, id: string): Promise<void> {
  const rows = await db.update(documents).set({ binnedAt: new Date() }).where(eq(documents.id, id)).returning({ id: documents.id })
  found(rows[0], 'document')
}

/** Undoes adding documents: into the bin, along with what was only suggested because of them. */
export async function takeBackDocuments(tx: Tx, ids: string[]): Promise<void> {
  if (!ids.length) return
  const linked = tx.select({ id: documentLinks.claimId }).from(documentLinks).where(inArray(documentLinks.documentId, ids))
  await tx.delete(claims).where(and(eq(claims.status, 'suggested'), inArray(claims.id, linked)))
  await tx.update(documents).set({ binnedAt: new Date() }).where(inArray(documents.id, ids))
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
