import { createHash } from 'node:crypto'
import { ruleYears } from '@relio/tax-rules'
import { and, arrayOverlaps, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, ne, or } from 'drizzle-orm'
import { isError } from 'h3'
import type { Db } from '../../db/client'
import { documents, mailboxes, mailFinds, mailFolders, mailPicks, mailSkips, mailYears, payerAnswers, type YearMark } from '../../db/schema'
import { issuerKey } from '../../shared/issuer'
import type { MailProblem, MailWhat, YearProgress } from '../../shared/mail'
import { ReadingFailed } from '../lib/ai-service'
import type { AskModel } from '../lib/ask-model'
import { creditIn, maskAccounts, type CreditRead } from '../lib/credit-text'
import type { JudgeMail, Verdict } from '../lib/judge-mail'
import { MailFailed, type MailReader, type MailSummary, type WithMail } from '../lib/mail'
import { mailPdf, openMail, type OpenedMail } from '../lib/mail-content'
import { likelyTax } from '../lib/mail-rules'
import { pickMatches, senderOf, type PickRule } from '../lib/mail-search'
import { receiptDetails } from '../lib/receipt-text'
import { sniff } from '../lib/sniff'
import { decryptText, encryptText } from '../utils/encryption'
import { found, refuse, yearOf } from './common'
import { takeBackDocuments, type Vault } from './documents'
import { passwordOpened, passwordsFor, rememberPassword } from './file-passwords'
import { getTaxpayer } from './people'
import { addDocument, fileAsCredit, isReadCredit, readDocument, readWithProvider } from './reading'
import { claimChoices } from './year'

type Box = typeof mailboxes.$inferSelect

/** What is remembered about an email that may matter. */
export interface Find {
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
  /** For money received: what the notice says, read by rules on this server. The account is its last four digits only. */
  credit?: CreditRead
}

/** One check opens at most this many emails, which also limits what an AI service can charge. The next goes on from there. */
export const MOST_PER_CHECK = 200
/** How many emails of an earlier year are listed in one go. */
const LISTED_AT_ONCE = 500
const LEASE_MS = 10 * 60_000
export const PROBLEMS = {
  signIn: 'The mail server did not accept this address and password.',
  unreachable: 'The mail server could not be reached. Check its name and try again.',
} as const

export const keyOf = (box: Pick<Box, 'id'>, folder: string, uidValidity: string, { messageId, uid }: Pick<MailSummary, 'messageId' | 'uid'>): string =>
  createHash('sha256').update(messageId ?? `${box.id}\n${folder}\n${uidValidity}\n${uid}`).digest('hex')
export { senderOf }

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
  const [rows, skips, picks] = await Promise.all([
    db.select().from(mailboxes).orderBy(asc(mailboxes.createdAt), asc(mailboxes.id)),
    db.select().from(mailSkips).orderBy(asc(mailSkips.sender)),
    db.select().from(mailPicks).orderBy(asc(mailPicks.sender)),
  ])
  return rows.map(({ id, personId, address, host, problem, since, checkedAt, busyUntil }) => ({
    id, personId, address, host, problem, since, checkedAt: checkedAt?.toISOString() ?? null,
    checking: busyUntil !== null && busyUntil > now,
    skipped: skips.filter(s => s.mailboxId === id).map(s => ({ id: s.id, sender: s.sender })),
    picked: picks.filter(p => p.mailboxId === id).map(p => ({ id: p.id, sender: p.sender, words: p.words })),
  }))
}

/** What was kept from it stays. */
export async function removeMailbox(db: Db, id: string): Promise<void> {
  await db.delete(mailboxes).where(eq(mailboxes.id, id))
}
export async function unskipSender(db: Db, id: string): Promise<void> {
  await db.delete(mailSkips).where(eq(mailSkips.id, id))
}

/** From now on the hourly check lists this sender's mail, whatever it looks like. Asking for a sender again replaces the words. A skip of the same sender ends. */
export async function pickSender(db: Db, mailboxId: string, { sender, words }: PickRule, what: MailWhat): Promise<string> {
  found((await db.select({ id: mailboxes.id }).from(mailboxes).where(eq(mailboxes.id, mailboxId)))[0], 'mailbox')
  const values = { sender: sender.trim().toLowerCase(), words: words?.trim().toLowerCase() || null, what }
  await db.delete(mailSkips).where(and(eq(mailSkips.mailboxId, mailboxId), eq(mailSkips.sender, values.sender)))
  const [row] = await db.insert(mailPicks).values({ mailboxId, ...values })
    .onConflictDoUpdate({ target: [mailPicks.mailboxId, mailPicks.sender], set: { words: values.words, what } }).returning({ id: mailPicks.id })
  return found(row, 'rule').id
}
export async function unpickSender(db: Db, id: string): Promise<void> {
  await db.delete(mailPicks).where(eq(mailPicks.id, id))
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

/**
 * What a notice of money received says, from its files first and the email's own words for whatever they leave out.
 * A bank's PDF names the payer and the email often does not.
 */
function creditOf(mail: OpenedMail, today: string): CreditRead {
  const files = creditIn(mail.files.map(f => f.text ?? '').join('\n'), today, true)
  const body = creditIn(mail.text, today, true)
  return {
    amountSen: files?.amountSen ?? body?.amountSen ?? null, creditedOn: files?.creditedOn ?? body?.creditedOn ?? null, payer: files?.payer ?? body?.payer ?? null,
    reference: files?.reference ?? body?.reference ?? null, accountLast4: files?.accountLast4 ?? body?.accountLast4 ?? null,
  }
}

async function verdictOn(mail: OpenedMail, guess: MailWhat, year: number, db: Db, judge: JudgeMail | null, today: string): Promise<Verdict & { credit?: CreditRead }> {
  if (guess === 'credit') {
    const credit = creditOf(mail, today)
    // Read in full by rules, so it goes to no AI service. One that cannot be read is sorted like any other email, and asks.
    if (credit.amountSen !== null) return { what: 'credit', vendor: credit.payer, totalSen: credit.amountSen, reliefCode: null, credit }
    const verdict = await verdictBy(mail, guess, year, db, judge, today)
    return verdict.what === 'credit' ? { ...verdict, credit: { ...credit, payer: credit.payer ?? verdict.vendor, amountSen: verdict.totalSen } } : verdict
  }
  return verdictBy(mail, guess, year, db, judge, today)
}

async function verdictBy(mail: OpenedMail, guess: MailWhat, year: number, db: Db, judge: JudgeMail | null, today: string): Promise<Verdict> {
  if (!judge) return byRules(guess, mail, today)
  try { return await judge({ mail, year, reliefs: await reliefsFor(db, year) }) }
  catch (error) {
    // One email a model cannot sort must not hold up the rest. A service that is down should be tried again later.
    if (error instanceof ReadingFailed && (error.reason === 'unreadable' || error.reason === 'textOnly')) return byRules(guess, mail, today)
    throw error
  }
}

/** `stop` is asked before each email is opened: true ends the check there, as if it had opened all it may. `opened` hears how many it has opened. */
export interface CheckDeps { withMail: WithMail, judge: JudgeMail | null, today: string, stop?: () => Promise<boolean>, opened?: (count: number) => Promise<void> }

/** Goes through new mail and leaves anything that may matter waiting. Safe to run again after stopping anywhere. */
export async function checkMailbox(db: Db, secret: string, id: string, { withMail, judge, today, stop, opened: tell }: CheckDeps): Promise<{ found: number, problem: MailProblem | null } | null> {
  const lease = (): Date => new Date(Date.now() + LEASE_MS)
  const [box] = await db.update(mailboxes).set({ busyUntil: lease() })
    .where(and(eq(mailboxes.id, id), or(isNull(mailboxes.busyUntil), lt(mailboxes.busyUntil, new Date())))).returning()
  if (!box) return null
  let added = 0
  let opened = 0
  /** Asked to stop. What is left waits for the next check, exactly as when a check is full. */
  let stopped = false
  let problem: MailProblem | null = null
  const passwords = await passwordsFor(db, secret, box.personId)
  const picks = await db.select().from(mailPicks).where(eq(mailPicks.mailboxId, id))

  /** Opens an email that may matter and is not known yet. 'full' when this check has opened all it may, so the email waits for the next. */
  async function look(mail: MailReader, folder: string, uidValidity: string, message: MailSummary): Promise<'passed' | 'opened' | 'full'> {
    // A sender the person asked for is picked up without any sign.
    const pick = picks.find(p => pickMatches(p, message))
    const guess = likelyTax(message) ?? pick?.what ?? null
    const sender = senderOf(message.from)
    if (!guess || (sender === box!.address && !message.to.includes(box!.address))) return 'passed'
    if (opened >= MOST_PER_CHECK) return 'full'
    const messageKey = keyOf(box!, folder, uidValidity, message)
    const [[known], [skipped]] = await Promise.all([
      db.select({ id: mailFinds.id }).from(mailFinds).where(and(eq(mailFinds.personId, box!.personId), eq(mailFinds.messageKey, messageKey))),
      db.select({ id: mailSkips.id }).from(mailSkips).where(and(eq(mailSkips.mailboxId, id), eq(mailSkips.sender, sender))),
    ])
    if (known || skipped) return 'passed'
    if (stop && await stop()) {
      stopped = true
      return 'full'
    }
    opened++
    await tell?.(opened)
    await db.update(mailboxes).set({ busyUntil: lease() }).where(eq(mailboxes.id, id))
    const source = await mail.open(folder, message.uid)
    if (!source) return 'opened'
    // An email too broken to open is passed over, or every later check would stop at it too.
    const content = await openWithSaved(db, secret, box!.personId, source, passwords).catch(() => null)
    const judged = content && await verdictOn(content, guess, yearOf(message.sentOn), db, judge, today)
    // An AI service cannot see into a locked file, which a payslip often is, so its "nothing" about one is not a no. Nor is it about a sender the person asked for.
    const stands = content && judged && !judged.what && (pick || (guess === 'pay' && content.files.some(f => f.locked)))
    // Money received is never collected by a check, whatever an AI service makes of an email picked out for something else.
    const verdict = stands ? { ...judged, what: guess } : judged && judged.what === 'credit' && guess !== 'credit' ? { ...judged, what: null } : judged
    if (content && verdict?.what) {
      const { what, vendor, totalSen, reliefCode, credit } = verdict
      const find: Find = {
        folder, uid: message.uid, uidValidity, messageId: message.messageId, from: message.from.slice(0, 300), subject: message.subject.slice(0, 300),
        what, vendor, totalSen, reliefCode, files: content.files.length, locked: content.files.some(f => f.locked), ...(credit ? { credit } : {}),
      }
      const rows = await db.insert(mailFinds).values({ mailboxId: id, personId: box!.personId, messageKey, sentOn: message.sentOn, content: encryptText(JSON.stringify(find), secret) })
        .onConflictDoNothing().returning({ id: mailFinds.id })
      added += rows.length
    }
    return 'opened'
  }

  async function readFolder(mail: MailReader, folder: string): Promise<void> {
    const at = and(eq(mailFolders.mailboxId, id), eq(mailFolders.path, folder))
    const [mark] = await db.select().from(mailFolders).where(at)
    const { uidValidity, lastUid, messages } = await mail.newSince(folder, mark ?? null, box!.since)
    const reached = async (uid: number): Promise<void> => {
      await db.insert(mailFolders).values({ mailboxId: id, path: folder, uidValidity, lastUid: uid })
        .onConflictDoUpdate({ target: [mailFolders.mailboxId, mailFolders.path], set: { uidValidity, lastUid: uid } })
    }
    for (const message of messages) {
      const did = await look(mail, folder, uidValidity, message)
      if (did === 'full') return reached(message.uid - 1)
      if (did === 'opened') await reached(message.uid)
    }
    await reached(lastUid)
  }

  /** One year of older mail, a part at a time. Every email opened is marked, so stopping anywhere neither leaves one out nor starts again. */
  async function readYear(mail: MailReader, folders: string[], row: typeof mailYears.$inferSelect): Promise<void> {
    const days = { since: `${row.year}-01-01`, before: `${row.year + 1}-01-01` }
    const marks: Record<string, YearMark> = { ...row.folders }
    let reachedOn = row.reachedOn
    const mine = and(eq(mailYears.mailboxId, id), eq(mailYears.year, row.year))
    for (const folder of folders) {
      while (!marks[folder]?.done) {
        if (opened >= MOST_PER_CHECK || stopped) return
        await db.update(mailboxes).set({ busyUntil: lease() }).where(eq(mailboxes.id, id))
        const { uidValidity, messages, reached, more } = await mail.within(folder, marks[folder] ?? null, days, LISTED_AT_ONCE)
        const at = async (uid: number, done = false): Promise<void> => {
          marks[folder] = { uidValidity, lastUid: uid, done }
          await db.update(mailYears).set({ folders: marks, reachedOn }).where(mine)
        }
        for (const message of messages) {
          const did = await look(mail, folder, uidValidity, message)
          if (did === 'full') return at(message.uid - 1)
          reachedOn = message.sentOn
          if (did === 'opened') await at(message.uid)
        }
        await at(reached, !more)
      }
    }
    await db.update(mailYears).set({ doneAt: new Date() }).where(mine)
  }

  try {
    await withMail({ host: box.host, address: box.address, password: decryptText(box.encryptedPassword, secret) }, async (mail) => {
      const folders = await mail.folders()
      for (const folder of folders) if (!stopped) await readFolder(mail, folder)
      // New mail came first, so a long year cannot hold it up. The year gets what is left of this check.
      const years = await db.select().from(mailYears).where(and(eq(mailYears.mailboxId, id), isNull(mailYears.doneAt))).orderBy(asc(mailYears.createdAt), desc(mailYears.year))
      for (const row of years) if (!stopped) await readYear(mail, folders, row)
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

const startOf = (year: number): string => `${year}-01-01`
/** The years someone can still ask for: with rules, not to come, and not yet gone through in every mailbox. */
const yearsToOffer = (today: string): number[] => ruleYears().filter(y => y <= yearOf(today)).sort((a, b) => b - a)

/**
 * Starts going through one year of older mail in every mailbox that neither follows that year already nor was started on it.
 * Returns the mailboxes it started, so pressing twice starts nothing twice.
 */
export async function lookThroughYear(db: Db, year: number, today: string): Promise<string[]> {
  if (!yearsToOffer(today).includes(year)) throw refuse('Relio has no rules for that year, so it cannot sort its email.')
  const boxes = await db.select({ id: mailboxes.id }).from(mailboxes).where(gt(mailboxes.since, startOf(year))).orderBy(asc(mailboxes.createdAt))
  if (!boxes.length) return []
  const started = await db.insert(mailYears).values(boxes.map(b => ({ mailboxId: b.id, year }))).onConflictDoNothing().returning({ id: mailYears.mailboxId })
  return boxes.map(b => b.id).filter(id => started.some(s => s.id === id))
}

/** Stops going through a year in these mailboxes. What was found stays, and the year can be started again. */
export async function stopLookingThrough(db: Db, year: number, mailboxIds: string[]): Promise<void> {
  if (mailboxIds.length) await db.delete(mailYears).where(and(eq(mailYears.year, year), inArray(mailYears.mailboxId, mailboxIds), isNull(mailYears.doneAt)))
}

/** At start. No check can be running, so none may leave its mailbox marked as busy until the mark runs out. */
export async function releaseMailboxes(db: Db): Promise<void> {
  await db.update(mailboxes).set({ busyUntil: null }).where(isNotNull(mailboxes.busyUntil))
}

export interface EarlierMail {
  /** Newest first. A year stays on offer until every mailbox has been started on it, so one connected later can catch up. */
  choices: number[]
  running: YearProgress[]
  /** Years asked for that every mailbox is through. */
  looked: number[]
  /** Mailboxes with a year to go through that the last check could not read. */
  stuck: { id: string, address: string, problem: MailProblem }[]
}

export async function earlierMail(db: Db, today: string): Promise<EarlierMail> {
  const [boxes, rows] = await Promise.all([
    db.select().from(mailboxes).orderBy(asc(mailboxes.createdAt), asc(mailboxes.id)),
    db.select().from(mailYears),
  ])
  const result: EarlierMail = { choices: [], running: [], looked: [], stuck: [] }
  for (const year of yearsToOffer(today)) {
    const own = rows.filter(r => r.year === year)
    const lacking = boxes.filter(b => b.since > startOf(year) && !own.some(r => r.mailboxId === b.id))
    const open = own.filter(r => !r.doneAt)
    if (lacking.length) result.choices.push(year)
    if (open.length) result.running.push({ year, done: own.length - open.length, of: own.length, reachedOn: open.length === 1 ? open[0]?.reachedOn ?? null : null })
    else if (own.length && !lacking.length) result.looked.push(year)
  }
  const waiting = new Set(rows.filter(r => !r.doneAt).map(r => r.mailboxId))
  result.stuck = boxes.flatMap(({ id, address, problem }) => problem && waiting.has(id) ? [{ id, address, problem }] : [])
  return result
}

/** A refused password is not tried again by itself: mail servers lock an account after too many. */
export const mailboxesToCheck = async (db: Db): Promise<string[]> =>
  (await db.select({ id: mailboxes.id }).from(mailboxes).where(or(isNull(mailboxes.problem), ne(mailboxes.problem, 'signIn'))).orderBy(asc(mailboxes.createdAt))).map(b => b.id)

export const readFind = (content: string | null, secret: string): Find => JSON.parse(decryptText(found(content ?? undefined, 'email'), secret)) as Find

/** The name a sender goes by, when there is one. */
export const nameOf = (from: string): string | null => /^(.*?)\s*<[^<>]+>\s*$/.exec(from)?.[1]?.replace(/^"|"$/g, '').trim() || null

export async function listFinds(db: Db, secret: string, personId: string) {
  const rows = await db.select().from(mailFinds)
    .where(and(eq(mailFinds.personId, personId), inArray(mailFinds.status, ['waiting', 'dismissed']), isNotNull(mailFinds.content)))
    .orderBy(desc(mailFinds.sentOn), desc(mailFinds.createdAt), desc(mailFinds.id))
  // A relief can be renamed or dropped between years, so each email gets the name from its own year.
  const names = new Map<number, Map<string, string>>()
  for (const year of new Set(rows.map(r => yearOf(r.sentOn)))) names.set(year, new Map((await reliefsFor(db, year)).map(r => [r.code, r.name])))
  const said = new Map((await db.select({ key: payerAnswers.payerKey, what: payerAnswers.what }).from(payerAnswers).where(eq(payerAnswers.personId, personId))).map(a => [a.key, a.what]))
  /** The notices of money received already listed, by what makes two of them the same money: a bank often sends one twice. */
  const seen = new Set<string>()
  const list = (status: 'waiting' | 'dismissed') => rows.filter(r => r.status === status).reverse().map(({ id, sentOn, content }) => {
    const { from, subject, what, vendor, totalSen, reliefCode, files, locked, credit } = readFind(content, secret)
    const same = what === 'credit' && credit?.creditedOn && totalSen !== null && issuerKey(credit.payer ?? vendor)
      ? `${status} ${issuerKey(credit.payer ?? vendor)} ${credit.creditedOn} ${totalSen} ${credit.reference ?? ''}` : null
    const repeat = same !== null && seen.has(same)
    if (same) seen.add(same)
    return {
      // It says the same as an earlier notice in this list. Kept, it is a copy in Records, and the money is counted once.
      repeat,
      id, sentOn, sender: senderOf(from), senderName: nameOf(from), subject, what, vendor, totalSen, relief: reliefCode ? names.get(yearOf(sentOn))?.get(reliefCode) ?? null : null, files, locked,
      // For money received: who paid, under one key however the name is printed, so one payer's transfers are asked about once.
      payer: what === 'credit' ? credit?.payer ?? vendor : null, payerKey: what === 'credit' ? issuerKey(credit?.payer ?? vendor) : null, creditedOn: credit?.creditedOn ?? null,
      // What the person said about this payer before. It is only shown: keeping the email counts nothing.
      said: what === 'credit' ? said.get(issuerKey(credit?.payer ?? vendor) ?? '') ?? null : null,
    }
  }).reverse()
  return { waiting: list('waiting'), aside: list('dismissed') }
}

const GONE = 'This email is no longer in the mailbox. If you have the file, add it yourself.'

/** Signs in once, however many emails are needed. */
async function inMailbox<T>(db: Db, secret: string, id: string, withMail: WithMail, use: (fetch: (find: Find) => Promise<Uint8Array | null>) => Promise<T>): Promise<T> {
  const box = found((await db.select().from(mailboxes).where(eq(mailboxes.id, id)))[0], 'mailbox')
  try {
    return await withMail({ host: box.host, address: box.address, password: decryptText(box.encryptedPassword, secret) }, mail => use(async (find) => {
      if (find.messageId) return mail.openById(find.messageId)
      const { uidValidity } = await mail.newSince(find.folder, { uidValidity: find.uidValidity, lastUid: find.uid }, '2999-01-01')
      return uidValidity === find.uidValidity ? mail.open(find.folder, find.uid) : null
    }))
  }
  catch (error) { throw error instanceof MailFailed ? refuse(PROBLEMS[error.why]) : error }
}

/** Opens an email with the passwords saved for its person, and notes each one that opened a file. */
async function openWithSaved(db: Db, secret: string, personId: string, source: Uint8Array, passwords?: string[]): Promise<OpenedMail> {
  const used = new Set<string>()
  const mail = await openMail(source, passwords ?? await passwordsFor(db, secret, personId), password => used.add(password))
  for (const password of used) await passwordOpened(db, secret, personId, password)
  return mail
}

const byMailbox = <T extends { mailboxId: string }>(rows: T[]): [string, T[]][] => [...Map.groupBy(rows, r => r.mailboxId)]
const waitingFinds = (db: Db, ids: string[]) => db.select().from(mailFinds).where(and(inArray(mailFinds.id, ids), eq(mailFinds.status, 'waiting')))

async function openFind(db: Db, secret: string, id: string, withMail: WithMail): Promise<OpenedMail> {
  const row = found((await db.select().from(mailFinds).where(eq(mailFinds.id, id)))[0], 'email')
  const source = await inMailbox(db, secret, row.mailboxId, withMail, fetch => fetch(readFind(row.content, secret)))
  if (!source) throw refuse(GONE)
  return openWithSaved(db, secret, row.personId, source)
}

const listed = (files: OpenedMail['files']) => files.map(({ name, locked }) => ({ name, locked }))

/** What the email says, fetched when someone wants to look before deciding. */
export async function viewFind(db: Db, secret: string, id: string, withMail: WithMail) {
  const { text, files } = await openFind(db, secret, id, withMail)
  // A bank's notice prints the whole account number. Only its last four digits are shown.
  return { text: maskAccounts(text), files: listed(files) }
}
export async function findFile(db: Db, secret: string, id: string, index: number, withMail: WithMail) {
  const { name, bytes } = found((await openFind(db, secret, id, withMail)).files[index], 'file')
  return { name, bytes, mime: found(sniff(bytes) ?? undefined, 'file') }
}

/**
 * reads says whether an AI service will go over the files afterwards, with readKept. locked counts the files it cannot. elsewhere has the year of each file, already read, that is not from the year its email was sent, and years the year of every such file.
 * since is given when a keeping that was cut off is taken up again: a file saved since then by that same keeping is this one's, and not a copy of someone else's.
 */
export interface KeepDeps { withMail: WithMail, reads: boolean, today: string, since?: Date }
export interface KeepResult {
  kept: string[], gone: number, locked: number, toRead: string[], elsewhere: number[], years: number[]
  /** The documents kept that are money received, which wait for the person to say what the money is. */
  received: string[]
}

/** How keeping one email went. `handled`: someone decided about it in the meantime, so it was left as it is. `failed`: it stays on the list. */
export type KeptOne = { id: string } & (
  | { state: 'kept', toRead: boolean, locked: number, years: number[], elsewhere: number[], received: string[] }
  | { state: 'gone' }
  | { state: 'handled', status: 'reading' | 'kept' | 'dismissed' | null }
  | { state: 'failed', reason: string }
)

const NOT_KEPT = 'Relio could not keep this one. It is still on your list.'
const whyNot = (error: unknown): string => error instanceof MailFailed ? PROBLEMS[error.why]
  : isError(error) && error.statusCode < 500 && error.statusMessage ? error.statusMessage : NOT_KEPT

/** A file that is in Records already, but only because this same keeping saved it before it was cut off. */
async function savedBy(db: Db, documentId: string, since: Date | undefined): Promise<boolean> {
  if (!since) return false
  const [fresh] = await db.select({ id: documents.id }).from(documents).where(and(eq(documents.id, documentId), gte(documents.receivedAt, since)))
  if (!fresh) return false
  const [owned] = await db.select({ id: mailFinds.id }).from(mailFinds).where(arrayOverlaps(mailFinds.documentIds, [documentId])).limit(1)
  return !owned
}

/**
 * Fetches the emails again and saves their files, one email at a time, and says how each went as soon as it is done.
 * Each email is finished before the next is begun, so stopping anywhere leaves every email either kept or still on the list.
 * `each` answers false to stop there. One that fails does not stop the others.
 */
export async function keepEach(db: Db, vault: Vault, ids: string[], { withMail, reads, today, since }: KeepDeps, each: (one: KeptOne, error?: unknown) => Promise<boolean | void>): Promise<void> {
  const waiting = await waitingFinds(db, ids)
  let going = true
  /** What `each` itself threw, which is never an email's failure. */
  let broke: { error: unknown } | undefined
  const say = async (one: KeptOne, error?: unknown): Promise<void> => {
    if (!going) return
    try { if (await each(one, error) === false) going = false }
    catch (thrown) {
      broke = { error: thrown }
      throw thrown
    }
  }
  const known = ids.filter(id => !waiting.some(w => w.id === id))
  if (known.length) {
    const rows = await db.select({ id: mailFinds.id, status: mailFinds.status }).from(mailFinds).where(inArray(mailFinds.id, known))
    for (const id of known) {
      const status = rows.find(r => r.id === id)?.status
      await say({ id, state: 'handled', status: status === undefined || status === 'waiting' ? null : status })
    }
  }

  async function keepOne(row: typeof waiting[number], fetch: (find: Find) => Promise<Uint8Array | null>): Promise<KeptOne> {
    const content = readFind(row.content, vault.key)
    const source = await fetch(content)
    if (!source) return { id: row.id, state: 'gone' }
    const mail = await openMail(source, await passwordsFor(db, vault.key, row.personId))
    // The email is kept as a file of its own words, without any whole account number in it.
    const files = mail.files.length ? mail.files : [{ name: `${mail.subject.slice(0, 150) || 'Email'}.pdf`, bytes: mailPdf({ ...mail, text: maskAccounts(mail.text) }, row.sentOn), locked: false }]
    const added: string[] = []
    const years: number[] = []
    let readable = false
    for (const { name, bytes, locked } of files) {
      const saved = await addDocument(db, vault, { personId: row.personId, year: yearOf(row.sentOn), fileName: name, bytes }, today)
      const own = saved.duplicate && saved.personId === row.personId && await savedBy(db, saved.id, since)
      if (saved.duplicate && !(saved.fromBin && saved.personId === row.personId) && !own) continue
      // Saved before the keeping was cut off, perhaps without having been read.
      if (own) await readDocument(db, vault, saved.id, today)
      added.push(saved.id)
      // The email was sorted as a tax letter, so nobody has to sort its files again. What the person already chose stays.
      if (content.what === 'tax') await db.update(documents).set({ kind: 'tax' }).where(and(eq(documents.id, saved.id), isNull(documents.kind)))
      // The email was sorted as money received. With one file, what the email said fills what the file itself did not.
      if (content.what === 'credit' && files.length === 1 && (!saved.duplicate || own)) {
        await fileAsCredit(db, vault, saved.id, content.credit ?? { amountSen: content.totalSen, creditedOn: null, payer: content.vendor, reference: null, accountLast4: null }, today)
      }
      if (!saved.duplicate || own) saved.year = found((await db.select({ year: documents.year }).from(documents).where(eq(documents.id, saved.id)))[0], 'document').year
      years.push(saved.year)
      // Money received that this server read in full has nothing left for an AI service to read.
      readable ||= !locked && !(reads && await isReadCredit(db, saved.id))
    }
    const received = added.length ? (await db.select({ id: documents.id }).from(documents).where(and(inArray(documents.id, added), eq(documents.kind, 'transfer')))).map(d => d.id) : []
    const toRead = reads && readable
    // Someone may have decided about it in another window in the meantime.
    const [changed] = await db.update(mailFinds).set({ status: toRead ? 'reading' : 'kept', handledAt: new Date(), documentIds: added })
      .where(and(eq(mailFinds.id, row.id), eq(mailFinds.status, 'waiting'))).returning({ id: mailFinds.id })
    if (!changed) return { id: row.id, state: 'handled', status: null }
    return {
      id: row.id, state: 'kept', toRead, locked: reads ? files.filter(f => f.locked).length : 0, received,
      years: toRead ? [] : years, elsewhere: toRead ? [] : years.filter(year => year !== yearOf(row.sentOn)),
    }
  }

  for (const [mailboxId, rows] of byMailbox(waiting)) {
    const said = new Set<string>()
    try {
      await inMailbox(db, vault.key, mailboxId, withMail, async (fetch) => {
        for (const row of rows) {
          if (!going) return
          let one: KeptOne
          let failure: unknown
          try { one = await keepOne(row, fetch) }
          catch (error) {
            failure = error
            one = { id: row.id, state: 'failed', reason: whyNot(error) }
          }
          said.add(row.id)
          await say(one, failure)
        }
      })
    }
    catch (error) {
      // The mailbox could not be opened at all, so none of its emails was touched.
      const left = rows.filter(r => !said.has(r.id))
      if (broke || !left.length) throw error
      for (const row of left) await say({ id: row.id, state: 'failed', reason: whyNot(error) }, error)
    }
    if (!going) return
  }
}

/** Fetches the emails again and saves their files. Those that left the mailbox stay on the list. The first one that fails ends it, with what was kept before it kept. */
export async function keepFinds(db: Db, vault: Vault, ids: string[], deps: KeepDeps): Promise<KeepResult> {
  const result: KeepResult = { kept: [], gone: 0, locked: 0, toRead: [], elsewhere: [], years: [], received: [] }
  let failure: { error: unknown } | undefined
  await keepEach(db, vault, ids, deps, async (one, error) => {
    if (one.state === 'failed') {
      failure = { error }
      return false
    }
    if (one.state === 'gone') result.gone++
    if (one.state !== 'kept') return
    result.kept.push(one.id)
    result.locked += one.locked
    result.received.push(...one.received)
    if (one.toRead) result.toRead.push(one.id)
    result.years.push(...one.years)
    result.elsewhere.push(...one.elsewhere)
  })
  if (failure) throw failure.error instanceof MailFailed ? refuse(PROBLEMS[failure.error.why]) : failure.error
  return result
}

/** years has the year each file is in now, and elsewhere those of them that are not the year the email was sent. */
export interface KeptReading { claims: number, unread: number, elsewhere: number[], years: number[] }

/**
 * Goes over the files of a kept email, once. A file that fails can still be read from Records.
 * `again` is for a reading that was cut off when the server stopped: the email no longer waits to be read, and is read all the same.
 * Reading a file a second time adds nothing twice, because a document that already has a claim is not given another.
 */
export async function readKept(db: Db, vault: Vault, id: string, ask: AskModel, today: string, again = false): Promise<KeptReading> {
  const [row] = await db.update(mailFinds).set({ status: 'kept' }).where(and(eq(mailFinds.id, id), again ? inArray(mailFinds.status, ['reading', 'kept']) : eq(mailFinds.status, 'reading'))).returning()
  const result: KeptReading = { claims: 0, unread: 0, elsewhere: [], years: [] }
  if (!row) return result
  for (const documentId of row.documentIds) {
    try {
      // Money received that was read in full by rules has nothing for an AI service to add, so it is not sent.
      if (await isReadCredit(db, documentId)) continue
      result.claims += (await readWithProvider(db, vault, documentId, ask, today)).claimIds.length
    }
    catch (error) {
      // Locked, or deleted since. Neither may stop the next file.
      if (!(error instanceof ReadingFailed) && !isError(error)) throw error
      result.unread++
    }
  }
  result.years = (await db.select({ year: documents.year }).from(documents).where(inArray(documents.id, row.documentIds))).map(d => d.year)
  result.elsewhere = result.years.filter(year => year !== yearOf(row.sentOn))
  return result
}

const PAGE_MS = 15 * 60_000
/** Kept emails whose files nobody has read, because the page that was doing it was closed. */
export const keptToRead = async (db: Db, now: Date): Promise<string[]> =>
  (await db.select({ id: mailFinds.id }).from(mailFinds).where(and(eq(mailFinds.status, 'reading'), lt(mailFinds.handledAt, new Date(now.getTime() - PAGE_MS))))
    .orderBy(asc(mailFinds.handledAt))).map(r => r.id)

/** Kept emails that were to be read are left unread, because the person stopped the reading. Each can still be read from Records. */
export async function leaveUnread(db: Db, ids: string[]): Promise<void> {
  if (ids.length) await db.update(mailFinds).set({ status: 'kept' }).where(and(inArray(mailFinds.id, ids), eq(mailFinds.status, 'reading')))
}

/** How an email that is kept already stands, said the way keeping it says it. For a keeping that was cut off after this email and before it was written down. */
export async function keptAlready(db: Db, id: string): Promise<KeptOne | null> {
  const [row] = await db.select().from(mailFinds).where(and(eq(mailFinds.id, id), inArray(mailFinds.status, ['reading', 'kept'])))
  if (!row) return null
  const docs = row.documentIds.length ? await db.select({ id: documents.id, year: documents.year, kind: documents.kind }).from(documents).where(inArray(documents.id, row.documentIds)) : []
  const toRead = row.status === 'reading'
  const years = toRead ? [] : docs.map(d => d.year)
  return { id, state: 'kept', toRead, locked: 0, received: docs.filter(d => d.kind === 'transfer').map(d => d.id), years, elsewhere: years.filter(year => year !== yearOf(row.sentOn)) }
}

/** With skipSender, everything else waiting from those senders goes too, and nothing new from them is shown. */
export async function dismissFinds(db: Db, secret: string, ids: string[], skipSender: boolean): Promise<string[]> {
  const gone = new Set(ids)
  if (skipSender) {
    for (const [mailboxId, rows] of byMailbox(await waitingFinds(db, ids))) {
      const senders = new Set(rows.map(r => senderOf(readFind(r.content, secret).from)))
      const waiting = await db.select().from(mailFinds).where(and(eq(mailFinds.mailboxId, mailboxId), eq(mailFinds.status, 'waiting')))
      for (const row of waiting) if (senders.has(senderOf(readFind(row.content, secret).from))) gone.add(row.id)
      if (senders.size) await db.insert(mailSkips).values([...senders].map(sender => ({ mailboxId, sender }))).onConflictDoNothing()
    }
  }
  return (await db.update(mailFinds).set({ status: 'dismissed', handledAt: new Date() })
    .where(and(inArray(mailFinds.id, [...gone]), eq(mailFinds.status, 'waiting'))).returning({ id: mailFinds.id })).map(r => r.id)
}

/** Undoes keeping or setting aside. Wanting an email back also means wanting to hear from its sender. */
export async function restoreFinds(db: Db, secret: string, ids: string[]): Promise<void> {
  await db.transaction(async (tx) => {
    const rows = await tx.select().from(mailFinds).where(and(inArray(mailFinds.id, ids), ne(mailFinds.status, 'waiting'), isNotNull(mailFinds.content))).for('update')
    if (!rows.length) return
    await takeBackDocuments(tx, rows.flatMap(r => r.documentIds))
    for (const [mailboxId, own] of byMailbox(rows)) {
      const senders = [...new Set(own.map(r => senderOf(readFind(r.content, secret).from)))]
      await tx.delete(mailSkips).where(and(eq(mailSkips.mailboxId, mailboxId), inArray(mailSkips.sender, senders)))
    }
    await tx.update(mailFinds).set({ status: 'waiting', handledAt: null, documentIds: [] }).where(inArray(mailFinds.id, rows.map(r => r.id)))
  })
}

const UNDO_DAYS = 30
/** Until then a decision can be undone. After it, only that the email was dealt with is remembered. */
export async function forgetFinds(db: Db, now: Date): Promise<number> {
  const rows = await db.update(mailFinds).set({ content: null })
    .where(and(ne(mailFinds.status, 'waiting'), isNotNull(mailFinds.content), lt(mailFinds.handledAt, new Date(now.getTime() - UNDO_DAYS * 86_400_000)))).returning({ id: mailFinds.id })
  return rows.length
}

const withLock = (find: Find, locked: boolean, secret: string): string => encryptText(JSON.stringify({ ...find, locked }), secret)

/** Opens one file of an email. Senders choose their own passwords, so it says nothing about any other file. Returns how its files now stand. */
export async function unlockFile(db: Db, secret: string, id: string, index: number, password: string, withMail: WithMail) {
  const row = found((await db.select().from(mailFinds).where(eq(mailFinds.id, id)))[0], 'email')
  const find = readFind(row.content, secret)
  const source = await inMailbox(db, secret, row.mailboxId, withMail, fetch => fetch(find))
  if (!source) throw refuse(GONE)
  if (found((await openMail(source, [password])).files[index], 'file').locked) throw refuse('That password does not open this file.')
  await rememberPassword(db, secret, row.personId, password)
  const { files } = await openWithSaved(db, secret, row.personId, source)
  await db.update(mailFinds).set({ content: withLock(find, files.some(f => f.locked), secret) }).where(and(eq(mailFinds.id, id), isNotNull(mailFinds.content)))
  return listed(files)
}

/** Tries the passwords already known on every locked email waiting. Says how many opened. */
export async function openLocked(db: Db, secret: string, personId: string, withMail: WithMail): Promise<number> {
  const waiting = await db.select().from(mailFinds).where(and(eq(mailFinds.personId, personId), eq(mailFinds.status, 'waiting')))
  const locked = waiting.map(row => ({ ...row, find: readFind(row.content, secret) })).filter(r => r.find.locked)
  const passwords = await passwordsFor(db, secret, personId)
  let opened = 0
  for (const [mailboxId, rows] of byMailbox(locked)) {
    await inMailbox(db, secret, mailboxId, withMail, async (fetch) => {
      for (const { id, find } of rows) {
        const source = await fetch(find)
        if (!source || (await openWithSaved(db, secret, personId, source, passwords)).files.some(f => f.locked)) continue
        await db.update(mailFinds).set({ content: withLock(find, false, secret) }).where(and(eq(mailFinds.id, id), eq(mailFinds.status, 'waiting')))
        opened++
      }
    })
  }
  return opened
}
