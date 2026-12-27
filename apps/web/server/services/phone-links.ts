import { createHash, randomBytes } from 'node:crypto'
import { and, asc, eq, gt, isNull, lt, or } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documents, phoneLinkFiles, phoneLinks } from '../../db/schema'
import { isLinkToken, LINK_BUSY, LINK_BUSY_STATUS, LINK_CAP_MS, LINK_ENDED, LINK_FULL, LINK_IDLE_MS, LINK_LOST_MS, LINK_MAX_FILES, LINK_MAX_TRIES, type LinkFileStatus } from '../../shared/phone-link'
import { found, refuse, type Tx } from './common'
import { getTaxpayer } from './people'

const FORGET_AFTER_MS = 24 * 60 * 60_000
const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex')
const ended = () => refuse(LINK_ENDED, 410)

type Link = typeof phoneLinks.$inferSelect
type FileRow = typeof phoneLinkFiles.$inferSelect
const isOpen = (link: Link, now: Date): boolean => !link.stoppedAt && link.expiresAt > now
const capOf = (link: Link): number => link.createdAt.getTime() + LINK_CAP_MS
const isLost = (file: FileRow, now: Date): boolean => file.status === 'arriving' && now.getTime() - file.createdAt.getTime() >= LINK_LOST_MS

/** The only time the link can be seen. It adds documents for one person, and does nothing else. */
export async function openPhoneLink(db: Db, input: { personId: string, year: number }, now = new Date()): Promise<{ id: string, token: string }> {
  await getTaxpayer(db, input.personId)
  const longAgo = new Date(now.getTime() - FORGET_AFTER_MS)
  await db.delete(phoneLinks).where(or(lt(phoneLinks.expiresAt, longAgo), lt(phoneLinks.stoppedAt, longAgo)))
  const token = randomBytes(32).toString('base64url')
  const [row] = await db.insert(phoneLinks).values({ ...input, sha256: hashOf(token), createdAt: now, expiresAt: new Date(now.getTime() + LINK_IDLE_MS) }).returning({ id: phoneLinks.id })
  return { id: found(row, 'link').id, token }
}

export interface PhoneLinkFile { id: string, name: string, status: LinkFileStatus, /** Where the document is now. A copy can already be under someone else or another year. */ document: { id: string, personId: string, year: number } | null }
export interface PhoneLinkView { open: boolean, secondsLeft: number, personId: string, files: PhoneLinkFile[] }

/** What the computer that opened the link shows. Looking is what keeps the link open, up to its limit. */
export async function watchPhoneLink(db: Db, id: string, now = new Date()): Promise<PhoneLinkView> {
  return db.transaction(async (tx) => {
    const [link] = await tx.select().from(phoneLinks).where(eq(phoneLinks.id, id)).for('update')
    const row = found(link, 'link')
    const open = isOpen(row, now)
    if (open) await tx.update(phoneLinks).set({ expiresAt: new Date(Math.min(now.getTime() + LINK_IDLE_MS, capOf(row))) }).where(eq(phoneLinks.id, id))
    const files = await tx.select({ file: phoneLinkFiles, personId: documents.personId, year: documents.year }).from(phoneLinkFiles)
      .leftJoin(documents, eq(documents.id, phoneLinkFiles.documentId))
      .where(eq(phoneLinkFiles.linkId, id)).orderBy(asc(phoneLinkFiles.createdAt), asc(phoneLinkFiles.id))
    return {
      open,
      secondsLeft: open ? Math.ceil((capOf(row) - now.getTime()) / 1000) : 0,
      personId: row.personId,
      files: files.map(({ file, personId, year }) => ({
        id: file.id,
        name: file.fileName,
        status: isLost(file, now) ? 'lost' : file.status,
        document: file.documentId && personId && year !== null ? { id: file.documentId, personId, year } : null,
      })),
    }
  })
}

/** Ends the link at once. Stopping one that has ended, or never was, changes nothing. */
export async function stopPhoneLink(db: Db, id: string, now = new Date()): Promise<void> {
  await db.update(phoneLinks).set({ stoppedAt: now }).where(and(eq(phoneLinks.id, id), isNull(phoneLinks.stoppedAt)))
}

/** One look-up whatever is sent, so the answer and the time it takes say nothing about a link that does not work. */
async function linkOf(db: Tx, token: string, now: Date, lock = false): Promise<Link | null> {
  const query = db.select().from(phoneLinks).where(and(eq(phoneLinks.sha256, hashOf(token)), isNull(phoneLinks.stoppedAt), gt(phoneLinks.expiresAt, now)))
  const [link] = await (lock ? query.for('update') : query)
  return link && isLinkToken(token) ? link : null
}

interface Room { left: number, busy: boolean }
async function roomIn(db: Tx, linkId: string, now: Date): Promise<Room> {
  const files = await db.select().from(phoneLinkFiles).where(eq(phoneLinkFiles.linkId, linkId))
  const arriving = files.filter(f => f.status === 'arriving' && !isLost(f, now)).length
  const kept = files.filter(f => f.status === 'added' || f.status === 'duplicate').length + arriving
  return { left: Math.max(0, Math.min(LINK_MAX_FILES - kept, LINK_MAX_TRIES - files.length)), busy: arriving > 0 }
}

/** How many more files the link takes, or null for one that does not work. This is all a link can find out. */
export async function checkPhoneLink(db: Db, token: string, now = new Date()): Promise<{ left: number } | null> {
  const link = await linkOf(db, token, now)
  return link ? { left: (await roomIn(db, link.id, now)).left } : null
}

/** Takes a place for one file before any of it is read, and says whose it is. */
export async function startFile(db: Db, token: string, name: string, now = new Date()): Promise<{ id: string, personId: string, year: number }> {
  return db.transaction(async (tx) => {
    const link = await linkOf(tx, token, now, true)
    if (!link) throw ended()
    const room = await roomIn(tx, link.id, now)
    if (!room.left) throw refuse(LINK_FULL, 429)
    // A file is held in memory while it arrives, so a link sends one at a time.
    if (room.busy) throw refuse(LINK_BUSY, LINK_BUSY_STATUS)
    const [file] = await tx.insert(phoneLinkFiles).values({ linkId: link.id, fileName: name.slice(0, 200) || 'File', createdAt: now }).returning({ id: phoneLinkFiles.id })
    return { id: found(file, 'file').id, personId: link.personId, year: link.year }
  })
}

export async function endFile(db: Db, id: string, result: { status: Exclude<LinkFileStatus, 'arriving' | 'lost'>, name?: string, documentId?: string }): Promise<void> {
  await db.update(phoneLinkFiles).set({ status: result.status, ...(result.name ? { fileName: result.name.slice(0, 200) } : {}), ...(result.documentId ? { documentId: result.documentId } : {}) }).where(eq(phoneLinkFiles.id, id))
}
