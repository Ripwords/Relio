import { and, asc, eq, inArray, isNotNull, isNull, lt } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documentPay, documents, filePasswordUses, filePasswords } from '../../db/schema'
import { decryptText, encryptText } from '../utils/encryption'
import { found, refuse, todayInMalaysia } from './common'
import { getTaxpayer } from './people'

/** Every saved password is tried on every locked file, so the list has an end. */
export const MOST_PASSWORDS = 50
/** How long a removed password can still be put back. */
const UNDO_MS = 3_600_000

type Row = typeof filePasswords.$inferSelect
const saved = (db: Db, personId: string, removed = false): Promise<Row[]> => db.select().from(filePasswords)
  .where(and(eq(filePasswords.personId, personId), removed ? isNotNull(filePasswords.removedAt) : isNull(filePasswords.removedAt)))
  .orderBy(asc(filePasswords.createdAt), asc(filePasswords.id))
const sameAs = (rows: Row[], secret: string, password: string): Row | undefined => rows.find(r => decryptText(r.encryptedPassword, secret) === password)

export async function passwordsFor(db: Db, secret: string, personId: string): Promise<string[]> {
  return (await saved(db, personId)).map(r => decryptText(r.encryptedPassword, secret))
}

/** True when it was not saved already. One removed a moment ago comes back as it was, with what it opened. */
async function keep(db: Db, secret: string, personId: string, password: string, most?: number): Promise<boolean> {
  const rows = await saved(db, personId)
  if (sameAs(rows, secret, password)) return false
  const removed = sameAs(await saved(db, personId, true), secret, password)
  if (most !== undefined && rows.length >= most) throw refuse(`${most} passwords are saved for this person. Remove one first.`)
  if (removed) await db.update(filePasswords).set({ removedAt: null }).where(eq(filePasswords.id, removed.id))
  else await db.insert(filePasswords).values({ personId, encryptedPassword: encryptText(password, secret) })
  return true
}

/** Only for a password that has just opened a file, so the list never fills with typing mistakes. */
export async function rememberPassword(db: Db, secret: string, personId: string, password: string): Promise<void> {
  await keep(db, secret, personId, password)
}

/** A password someone knows before its files arrive. False when it is already saved. */
export async function addFilePassword(db: Db, secret: string, personId: string, password: string): Promise<boolean> {
  await getTaxpayer(db, personId)
  return keep(db, secret, personId, password, MOST_PASSWORDS)
}

/** Notes that a saved password has just opened something: a kept document, or a file in an email when there is none yet. */
export async function passwordOpened(db: Db, secret: string, personId: string, password: string, documentId?: string): Promise<void> {
  const row = sameAs(await saved(db, personId), secret, password)
  if (!row) return
  await db.update(filePasswords).set({ lastUsedAt: new Date() }).where(eq(filePasswords.id, row.id))
  if (documentId) await db.insert(filePasswordUses).values({ documentId, passwordId: row.id }).onConflictDoUpdate({ target: filePasswordUses.documentId, set: { passwordId: row.id } })
}

export interface SavedPassword {
  id: string
  personId: string
  savedOn: string
  lastUsedOn: string | null
  /** False when it was saved before the documents it opens were noted, so `opens` may be short. */
  counted: boolean
  /** How many kept documents it opens. */
  opens: number
  /** Every one of them is a payslip. */
  payslips: boolean
  /** Who they are all from, when that is one sender. */
  from: string | null
}

/** What is saved for everyone, and what each one is for. Never the passwords. */
export async function listFilePasswords(db: Db): Promise<SavedPassword[]> {
  const rows = await db.select().from(filePasswords).where(isNull(filePasswords.removedAt)).orderBy(asc(filePasswords.createdAt), asc(filePasswords.id))
  const uses = rows.length
    ? await db.select({ passwordId: filePasswordUses.passwordId, vendor: documents.vendor, form: documentPay.form, employer: documentPay.employer }).from(filePasswordUses)
        .innerJoin(documents, eq(documents.id, filePasswordUses.documentId)).leftJoin(documentPay, eq(documentPay.documentId, documents.id))
        .where(inArray(filePasswordUses.passwordId, rows.map(r => r.id)))
    : []
  const opened = Map.groupBy(uses, u => u.passwordId)
  return rows.map((r) => {
    const mine = opened.get(r.id) ?? []
    const senders = new Set(mine.map(u => (u.employer ?? u.vendor)?.trim() || null))
    const [sender = null] = senders
    return {
      id: r.id, personId: r.personId, savedOn: todayInMalaysia(r.createdAt), lastUsedOn: r.lastUsedAt && todayInMalaysia(r.lastUsedAt), counted: r.counted,
      opens: mine.length, payslips: mine.length > 0 && mine.every(u => u.form === 'payslip'), from: senders.size === 1 ? sender : null,
    }
  })
}

/** Someone else's password is as good as not there. */
async function own(db: Db, personId: string, id: string): Promise<Row> {
  const [row] = await db.select().from(filePasswords).where(and(eq(filePasswords.id, id), eq(filePasswords.personId, personId)))
  return found(row, 'password')
}

/** The one password someone asked to see. */
export async function showFilePassword(db: Db, secret: string, personId: string, id: string): Promise<string> {
  const row = await own(db, personId, id)
  if (row.removedAt) found(undefined, 'password')
  return decryptText(row.encryptedPassword, secret)
}

/** It is no longer tried on anything. What was read with it stays, and it can be put back for a while. */
export async function removeFilePassword(db: Db, personId: string, id: string, now = new Date()): Promise<void> {
  const row = await own(db, personId, id)
  if (!row.removedAt) await db.update(filePasswords).set({ removedAt: now }).where(eq(filePasswords.id, id))
  await forgetRemovedPasswords(db, now)
}

/** Undo: the same password again, with its dates and the documents it opens. */
export async function restoreFilePassword(db: Db, personId: string, id: string): Promise<void> {
  await own(db, personId, id)
  await db.update(filePasswords).set({ removedAt: null }).where(eq(filePasswords.id, id))
}

/** Deletes for good what was removed long enough ago that Undo is out of reach. */
export async function forgetRemovedPasswords(db: Db, now: Date): Promise<number> {
  const rows = await db.delete(filePasswords).where(lt(filePasswords.removedAt, new Date(now.getTime() - UNDO_MS))).returning({ id: filePasswords.id })
  return rows.length
}
