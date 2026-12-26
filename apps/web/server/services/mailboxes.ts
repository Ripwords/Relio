import { createHash } from 'node:crypto'
import { ruleYears } from '@relio/tax-rules'
import { and, asc, desc, eq, inArray, isNull, lt, ne, or } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { mailboxes, mailFinds, mailFolders, mailSkips } from '../../db/schema'
import type { MailProblem, MailWhat } from '../../shared/mail'
import { ReadingFailed } from '../lib/ai-service'
import type { AskModel } from '../lib/ask-model'
import type { JudgeMail, Verdict } from '../lib/judge-mail'
import { MailFailed, type MailReader, type MailSummary, type WithMail } from '../lib/mail'
import { mailPdf, openMail, type OpenedMail } from '../lib/mail-content'
import { likelyTax } from '../lib/mail-rules'
import { receiptDetails } from '../lib/receipt-text'
import { decryptText, encryptText } from '../utils/encryption'
import { found, refuse, yearOf } from './common'
import type { Vault } from './documents'
import { getTaxpayer } from './people'
import { addDocument, readWithProvider } from './reading'
import { claimChoices } from './year'

type Box = typeof mailboxes.$inferSelect

/** What is remembered about an email that may matter. */
interface Find {
  folder: string
  uid: number
  uidValidity: string
  messageId: string | null
  from: string
  subject: string
  what: MailWhat
  vendor: string | null
  totalSen: number | null
  reliefCode: string | null
  files: number
  locked: boolean
}

/** One check opens at most this many emails, which also limits what an AI service can charge. The next goes on from there. */
export const MOST_PER_CHECK = 200
const LEASE_MS = 10 * 60_000
const PROBLEMS = {
  signIn: 'The mail server did not accept this address and password.',
  unreachable: 'The mail server could not be reached. Check its name and try again.',
} as const

const keyOf = (box: Box, folder: string, uidValidity: string, { messageId, uid }: MailSummary): string =>
  createHash('sha256').update(messageId ?? `${box.id}\n${folder}\n${uidValidity}\n${uid}`).digest('hex')
export const senderOf = (from: string): string => (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase()

export interface NewMailbox { personId: string, address: string, host: string, password: string }

export async function addMailbox(db: Db, secret: string, input: NewMailbox, withMail: WithMail, today: string): Promise<string> {
  await getTaxpayer(db, input.personId)
  const address = input.address.toLowerCase()
  try { await withMail({ ...input, address }, mail => mail.folders()) }
  catch (error) { throw error instanceof MailFailed ? refuse(PROBLEMS[error.why]) : error }
  const values = { host: input.host.toLowerCase(), encryptedPassword: encryptText(input.password, secret), problem: null }
  const [known] = await db.select().from(mailboxes).where(eq(mailboxes.address, address))
  if (known && known.personId !== input.personId) throw refuse('This mailbox is already connected for someone else.')
  const [row] = await db.insert(mailboxes).values({ personId: input.personId, address, since: `${yearOf(today)}-01-01`, ...values })
    .onConflictDoUpdate({ target: mailboxes.address, set: values }).returning({ id: mailboxes.id })
  return found(row, 'mailbox').id
}

export async function listMailboxes(db: Db, now = new Date()) {
  const [rows, skips] = await Promise.all([
    db.select().from(mailboxes).orderBy(asc(mailboxes.createdAt), asc(mailboxes.id)),
    db.select().from(mailSkips).orderBy(asc(mailSkips.sender)),
  ])
  return rows.map(({ id, personId, address, host, problem, since, checkedAt, busyUntil }) => ({
    id, personId, address, host, problem, since, checkedAt: checkedAt?.toISOString() ?? null,
    checking: busyUntil !== null && busyUntil > now,
    skipped: skips.filter(s => s.mailboxId === id).map(s => ({ id: s.id, sender: s.sender })),
  }))
}

/** What was kept from it stays. */
export async function removeMailbox(db: Db, id: string): Promise<void> {
  await db.delete(mailboxes).where(eq(mailboxes.id, id))
}
export async function unskipSender(db: Db, id: string): Promise<void> {
  await db.delete(mailSkips).where(eq(mailSkips.id, id))
}

/** A new year's rules can arrive after its first receipts, so those are sorted by the year before. */
async function reliefsFor(db: Db, year: number) {
  const known = ruleYears().filter(y => y <= year).sort((a, b) => b - a)[0]
  return known === undefined ? [] : claimChoices(db, known)
}

/** Without an AI service, the words that picked the email out are all there is to go on. */
const byRules = (what: MailWhat, mail: OpenedMail, today: string): Verdict => ({
  what, vendor: null, reliefCode: null,
  totalSen: receiptDetails([mail.text, ...mail.files.map(f => f.text ?? '')].join('\n'), today).totalSen,
})

async function verdictOn(mail: OpenedMail, guess: MailWhat, year: number, db: Db, judge: JudgeMail | null, today: string): Promise<Verdict> {
  if (!judge) return byRules(guess, mail, today)
  try { return await judge({ mail, year, reliefs: await reliefsFor(db, year) }) }
  catch (error) {
    // One email a model cannot sort must not hold up the rest. A service that is down should be tried again later.
    if (error instanceof ReadingFailed && (error.reason === 'unreadable' || error.reason === 'textOnly')) return byRules(guess, mail, today)
    throw error
  }
}

export interface CheckDeps { withMail: WithMail, judge: JudgeMail | null, today: string }

/** Goes through new mail and leaves anything that may matter waiting. Safe to run again after stopping anywhere. */
export async function checkMailbox(db: Db, secret: string, id: string, { withMail, judge, today }: CheckDeps): Promise<{ found: number, problem: MailProblem | null } | null> {
  const lease = (): Date => new Date(Date.now() + LEASE_MS)
  const [box] = await db.update(mailboxes).set({ busyUntil: lease() })
    .where(and(eq(mailboxes.id, id), or(isNull(mailboxes.busyUntil), lt(mailboxes.busyUntil, new Date())))).returning()
  if (!box) return null
  let added = 0
  let opened = 0
  let problem: MailProblem | null = null

  async function readFolder(mail: MailReader, folder: string): Promise<void> {
    const at = and(eq(mailFolders.mailboxId, id), eq(mailFolders.path, folder))
    const [mark] = await db.select().from(mailFolders).where(at)
    const { uidValidity, lastUid, messages } = await mail.newSince(folder, mark ?? null, box!.since)
    const reached = async (uid: number): Promise<void> => {
      await db.insert(mailFolders).values({ mailboxId: id, path: folder, uidValidity, lastUid: uid })
        .onConflictDoUpdate({ target: [mailFolders.mailboxId, mailFolders.path], set: { uidValidity, lastUid: uid } })
    }
    for (const message of messages) {
      const guess = likelyTax(message)
      const sender = senderOf(message.from)
      if (!guess || (sender === box!.address && !message.to.includes(box!.address))) continue
      if (opened >= MOST_PER_CHECK) return reached(message.uid - 1)
      const messageKey = keyOf(box!, folder, uidValidity, message)
      const [[known], [skipped]] = await Promise.all([
        db.select({ id: mailFinds.id }).from(mailFinds).where(and(eq(mailFinds.personId, box!.personId), eq(mailFinds.messageKey, messageKey))),
        db.select({ id: mailSkips.id }).from(mailSkips).where(and(eq(mailSkips.mailboxId, id), eq(mailSkips.sender, sender))),
      ])
      if (known || skipped) continue
      opened++
      await db.update(mailboxes).set({ busyUntil: lease() }).where(eq(mailboxes.id, id))
      const source = await mail.open(folder, message.uid)
      if (source) {
        // An email too broken to open is passed over, or every later check would stop at it too.
        const content = await openMail(source).catch(() => null)
        const verdict = content && await verdictOn(content, guess, yearOf(message.sentOn), db, judge, today)
        if (content && verdict?.what) {
          const { what, vendor, totalSen, reliefCode } = verdict
          const find: Find = {
            folder, uid: message.uid, uidValidity, messageId: message.messageId, from: message.from.slice(0, 300), subject: message.subject.slice(0, 300),
            what, vendor, totalSen, reliefCode, files: content.files.length, locked: content.files.some(f => f.locked),
          }
          const rows = await db.insert(mailFinds).values({ mailboxId: id, personId: box!.personId, messageKey, sentOn: message.sentOn, content: encryptText(JSON.stringify(find), secret) })
            .onConflictDoNothing().returning({ id: mailFinds.id })
          added += rows.length
        }
      }
      await reached(message.uid)
    }
    await reached(lastUid)
  }

  try {
    await withMail({ host: box.host, address: box.address, password: decryptText(box.encryptedPassword, secret) }, async (mail) => {
      for (const folder of await mail.folders()) await readFolder(mail, folder)
    })
  }
  catch (error) {
    problem = error instanceof MailFailed ? error.why : error instanceof ReadingFailed ? 'ai' : 'failed'
    if (problem === 'failed') throw error
  }
  finally {
    await db.update(mailboxes).set({ busyUntil: null, checkedAt: new Date(), problem }).where(eq(mailboxes.id, id))
  }
  return { found: added, problem }
}

/** A refused password is not tried again by itself: mail servers lock an account after too many. */
export const mailboxesToCheck = async (db: Db): Promise<string[]> =>
  (await db.select({ id: mailboxes.id }).from(mailboxes).where(or(isNull(mailboxes.problem), ne(mailboxes.problem, 'signIn'))).orderBy(asc(mailboxes.createdAt))).map(b => b.id)

const readFind = (content: string | null, secret: string): Find => JSON.parse(decryptText(found(content ?? undefined, 'email'), secret)) as Find

export async function listFinds(db: Db, secret: string, personId: string) {
  const rows = await db.select().from(mailFinds).where(and(eq(mailFinds.personId, personId), eq(mailFinds.status, 'waiting')))
    .orderBy(desc(mailFinds.sentOn), desc(mailFinds.createdAt), desc(mailFinds.id))
  const names = new Map((rows.length ? await reliefsFor(db, Math.max(...rows.map(r => yearOf(r.sentOn)))) : []).map(r => [r.code, r.name]))
  return rows.map(({ id, sentOn, content }) => {
    const { from, subject, what, vendor, totalSen, reliefCode, files, locked } = readFind(content, secret)
    return { id, sentOn, sender: senderOf(from), subject, what, vendor, totalSen, relief: reliefCode ? names.get(reliefCode) ?? null : null, files, locked }
  })
}

const waitingFind = async (db: Db, id: string) =>
  found((await db.select().from(mailFinds).where(and(eq(mailFinds.id, id), eq(mailFinds.status, 'waiting'))))[0], 'email')

export interface KeepResult { documentIds: string[], claims: number, unread: boolean }

/** Fetches the email again, saves its files, then reads them the same way as an upload. */
export async function keepFind(db: Db, vault: Vault, id: string, { withMail, ask, today }: { withMail: WithMail, ask: AskModel | null, today: string }): Promise<KeepResult> {
  const row = await waitingFind(db, id)
  const find = readFind(row.content, vault.key)
  const box = found((await db.select().from(mailboxes).where(eq(mailboxes.id, row.mailboxId)))[0], 'mailbox')
  let source: Uint8Array | null
  try {
    source = await withMail({ host: box.host, address: box.address, password: decryptText(box.encryptedPassword, vault.key) }, async (mail) => {
      if (find.messageId) return mail.openById(find.messageId)
      const { uidValidity } = await mail.newSince(find.folder, { uidValidity: find.uidValidity, lastUid: find.uid }, today)
      return uidValidity === find.uidValidity ? mail.open(find.folder, find.uid) : null
    })
  }
  catch (error) { throw error instanceof MailFailed ? refuse(PROBLEMS[error.why]) : error }
  if (!source) throw refuse('This email is no longer in the mailbox. If you have the file, add it yourself.')

  const mail = await openMail(source)
  const files = mail.files.length ? mail.files.map(f => ({ fileName: f.name, bytes: f.bytes, locked: f.locked })) : [{ fileName: `${mail.subject.slice(0, 150) || 'Email'}.pdf`, bytes: mailPdf(mail, row.sentOn), locked: false }]
  const result: KeepResult = { documentIds: [], claims: 0, unread: false }
  for (const { fileName, bytes, locked } of files) {
    const saved = await addDocument(db, vault, { personId: row.personId, year: yearOf(row.sentOn), fileName, bytes }, today)
    result.documentIds.push(saved.id)
    if (!ask || locked || saved.duplicate) continue
    try { result.claims += (await readWithProvider(db, vault, saved.id, ask, today)).claimIds.length }
    catch (error) {
      if (!(error instanceof ReadingFailed)) throw error
      result.unread = true
    }
  }
  await db.update(mailFinds).set({ status: 'kept', content: null }).where(eq(mailFinds.id, id))
  return result
}

/** With skipSender, everything else waiting from that sender goes too, and nothing new from it is shown. */
export async function dismissFind(db: Db, secret: string, id: string, skipSender: boolean): Promise<number> {
  const row = await waitingFind(db, id)
  const ids = [id]
  if (skipSender) {
    const sender = senderOf(readFind(row.content, secret).from)
    const others = await db.select().from(mailFinds).where(and(eq(mailFinds.mailboxId, row.mailboxId), eq(mailFinds.status, 'waiting')))
    ids.push(...others.filter(o => o.id !== id && senderOf(readFind(o.content, secret).from) === sender).map(o => o.id))
    await db.insert(mailSkips).values({ mailboxId: row.mailboxId, sender }).onConflictDoNothing()
  }
  await db.update(mailFinds).set({ status: 'dismissed', content: null }).where(inArray(mailFinds.id, ids))
  return ids.length
}
