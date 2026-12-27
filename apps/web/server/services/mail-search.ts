import { and, arrayOverlaps, asc, eq, inArray, isNotNull } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documentPay, documents, incomeSources, mailboxes, mailFinds, mailPicks } from '../../db/schema'
import { isGoogle, type MailWhat } from '../../shared/mail'
import { asked as askedIn } from '../../shared/mail-link'
import { maskAccounts } from '../lib/credit-text'
import { MailFailed, type MailSummary, type WithMail } from '../lib/mail'
import { openMail } from '../lib/mail-content'
import { likelyTax, moneyReceived } from '../lib/mail-rules'
import { matchOf, payslipQueries, pickFor, sameSite, wordsQueries, type KnownMail, type MailQuery, type Match } from '../lib/mail-search'
import { decryptText, encryptText } from '../utils/encryption'
import { found, refuse, yearOf } from './common'
import type { Vault } from './documents'
import { passwordsFor } from './file-passwords'
import { keepFinds, keyOf, nameOf, PROBLEMS, readFind, senderOf, type Find, type KeepDeps, type KeepResult } from './mailboxes'
import { payslipMonths } from './payslips'

type Box = typeof mailboxes.$inferSelect

/** Where an email found by a search is, so that keeping it fetches that one and nothing else. */
export interface FoundRef { mailboxId: string, folder: string, uid: number, uidValidity: string }

export interface Hit {
  ref: FoundRef
  /** What the email is known by once it is kept or set aside. */
  key: string
  sender: string
  senderName: string | null
  sentOn: string
  subject: string
  attachments: string[]
  /** From a sender of the job's payslips and named like them: ticked for the person. */
  likely: boolean
  /** `aside`: the person set it aside before, and can keep it after all. `kept`: its files are in Records already. `waiting`: it is on the list to decide. */
  state: 'new' | 'waiting' | 'aside' | 'kept'
  /** The month it was looked for, as YYYY-MM. */
  period: string | null
  /** For a kept one, a file of it in Records. */
  documentId: string | null
  /** The mailbox it is in, by its address. */
  mailbox: string
}

/** Why a pasted link brought nothing, counted over the links pasted. */
export interface Misses {
  /** Nothing in the link points to an email. */
  noId: number
  /** It is a link to a mailbox that is not connected, such as a Gmail link with no Gmail mailbox here. */
  noMailbox: number
  /** The mailbox was asked and does not have it. */
  notFound: number
}

export interface Looked {
  hits: Hit[]
  /** How many folders in how many mailboxes were asked, to say where it looked. */
  folders: number
  mailboxes: number
  /** There was more than is shown, or not enough time to ask everywhere. */
  more: boolean
  /** Mailboxes that could not be searched, each with what solves it. */
  stuck: { id: string, address: string, problem: 'signIn' | 'unreachable' }[]
  /** Links that were pasted and led to no email, by why. */
  misses: Misses
}

/** `stop` is asked before each folder: true ends the search there, with what was found so far. */
export interface LookDeps { withMail: WithMail, today: string, stop?: () => Promise<boolean> }

/** No more than this many emails are shown, and each way of asking a folder brings at most a few. */
export const MOST_FOUND = 50
const MOST_PER_ASK = 20
/** How long one mailbox is asked before what was found so far is shown. */
const MAILBOX_MS = 25_000

interface Ask { period: string | null, queries: MailQuery[], match: (mail: MailSummary) => Match, /** The one folder to ask, when a link names it. */ only?: string }
/** What to ask one mailbox. Nothing leaves the mailbox out. */
type Plan = (box: Box, gmail: boolean) => Ask[]

async function look(db: Db, secret: string, personId: string, plan: Plan, { withMail, stop }: LookDeps): Promise<Looked> {
  const boxes = await db.select().from(mailboxes).where(eq(mailboxes.personId, personId)).orderBy(asc(mailboxes.createdAt), asc(mailboxes.id))
  const result: Looked = { hits: [], folders: 0, mailboxes: 0, more: false, stuck: [], misses: { noId: 0, noMailbox: 0, notFound: 0 } }
  const seen = new Map<string, Hit & { rank: number }>()
  for (const box of boxes) {
    // A refused password is not tried again by itself: mail servers lock an account after too many.
    if (box.problem === 'signIn') {
      result.stuck.push({ id: box.id, address: box.address, problem: 'signIn' })
      continue
    }
    try {
      await withMail({ host: box.host, address: box.address, password: decryptText(box.encryptedPassword, secret) }, async (mail) => {
        const asks = plan(box, mail.gmail)
        if (!asks.length) return
        const until = Date.now() + MAILBOX_MS
        const every = asks.some(a => !a.only) ? await mail.everyFolder() : []
        result.mailboxes++
        result.folders += new Set([...every, ...asks.flatMap(a => a.only ?? [])]).size
        for (const { period, queries, match, only } of asks) {
          for (const query of queries) {
            for (const folder of only ? [only] : every) {
              if (Date.now() > until || seen.size >= MOST_FOUND * 2 || (stop && await stop())) {
                result.more = true
                return
              }
              const { uidValidity, messages, more } = await mail.find(folder, query, MOST_PER_ASK)
              result.more ||= more
              for (const message of messages) {
                const { likely, rank, fits } = match(message)
                const key = keyOf(box, folder, uidValidity, message)
                if (!fits || (seen.get(key)?.rank ?? -1) >= rank) continue
                seen.set(key, {
                  key, ref: { mailboxId: box.id, folder, uid: message.uid, uidValidity }, sender: senderOf(message.from), senderName: nameOf(message.from),
                  sentOn: message.sentOn, subject: message.subject.slice(0, 300), attachments: message.attachments.slice(0, 10).map(a => a.slice(0, 200)),
                  likely, rank, state: 'new', period, documentId: null, mailbox: box.address,
                })
              }
            }
          }
        }
      })
    }
    catch (error) {
      if (!(error instanceof MailFailed)) throw error
      result.stuck.push({ id: box.id, address: box.address, problem: error.why })
    }
  }

  const keys = [...seen.keys()]
  const known = keys.length ? await db.select().from(mailFinds).where(and(eq(mailFinds.personId, personId), inArray(mailFinds.messageKey, keys))) : []
  const keptDocs = known.flatMap(k => k.status === 'kept' || k.status === 'reading' ? k.documentIds : [])
  // A kept email that was read as a payslip is some month's payslip already, so it is not what is missing.
  const readAsPay = new Set((keptDocs.length ? await db.select({ id: documentPay.documentId }).from(documentPay).where(and(inArray(documentPay.documentId, keptDocs), isNotNull(documentPay.period))) : []).map(d => d.id))
  const hits: (Hit & { rank: number })[] = []
  for (const [key, hit] of seen) {
    const row = known.find(k => k.messageKey === key)
    const state = !row ? 'new' : row.status === 'waiting' ? 'waiting' : row.status === 'dismissed' ? 'aside' : 'kept'
    if (state === 'kept' && hit.period && row?.documentIds.some(id => readAsPay.has(id))) continue
    // What the person set aside in a hunt for a month is theirs to tick. One they pointed at with a link is ticked: the link is the decision.
    hits.push({ ...hit, state, likely: hit.likely && (state === 'new' || state === 'waiting' || (state === 'aside' && hit.period === null)), documentId: state === 'kept' ? row?.documentIds[0] ?? null : null })
  }
  hits.sort((a, b) => Number(a.state === 'kept') - Number(b.state === 'kept') || b.rank - a.rank || (a.sentOn < b.sentOn ? 1 : a.sentOn > b.sentOn ? -1 : 0))
  result.more ||= hits.length > MOST_FOUND
  result.hits = hits.slice(0, MOST_FOUND).map(({ rank: _, ...hit }) => hit)
  return result
}

/** The emails that brought this job's payslips, with their file names: what the next one will look like. */
async function knownPayslips(db: Db, secret: string, personId: string, sourceId: string, years: number[], today: string): Promise<KnownMail[]> {
  const ids = (await Promise.all(years.map(year => payslipMonths(db, personId, year, today))))
    .flatMap(jobs => jobs.filter(j => j.sourceId === sourceId).flatMap(j => j.months.flatMap(m => m.documentIds)))
  if (!ids.length) return []
  const [files, finds] = await Promise.all([
    db.select({ id: documents.id, name: documents.fileName }).from(documents).where(inArray(documents.id, ids)),
    db.select().from(mailFinds).where(and(eq(mailFinds.personId, personId), arrayOverlaps(mailFinds.documentIds, ids), isNotNull(mailFinds.content))),
  ])
  const fromMail = new Set(finds.flatMap(f => f.documentIds))
  const named = (documentIds: string[]): string[] => files.filter(f => documentIds.includes(f.id)).map(f => f.name)
  return [
    ...finds.map((f) => {
      const { from, subject } = readFind(f.content, secret)
      return { from, subject, files: named(f.documentIds) }
    }),
    // One that was added by hand, or whose email is no longer remembered, still shows how the files are named.
    ...files.filter(f => !fromMail.has(f.id)).map(f => ({ from: '', subject: '', files: [f.name] })),
  ]
}

/** Looks in every folder of every mailbox of the person for the payslips of these months, going by the ones the job already has. */
export async function lookForPayslips(db: Db, secret: string, personId: string, sourceId: string, periods: string[], deps: LookDeps): Promise<Looked> {
  const [job] = await db.select({ id: incomeSources.id }).from(incomeSources).where(and(eq(incomeSources.id, sourceId), eq(incomeSources.personId, personId), eq(incomeSources.kind, 'job')))
  found(job, 'job')
  const years = [...new Set(periods.flatMap(p => [yearOf(`${p}-01`) - 1, yearOf(`${p}-01`)]))]
  const known = await knownPayslips(db, secret, personId, sourceId, years, deps.today)
  return look(db, secret, personId, (_box, gmail) => periods.map(period => ({
    period, queries: payslipQueries({ period, known }, gmail),
    match: mail => matchOf(mail, { period, known }),
  })), deps)
}

/** Refuses what is too short to look for, before any mailbox is asked. */
export function checkAsked(input: string): void {
  const links = askedIn(input)
  const [only] = links
  if (links.length === 1 && only?.kind === 'words' && only.words.length < 2) throw refuse('Type a sender, a subject or a word from the email.')
}

const anything = (): Match => ({ likely: false, rank: 0, fits: true })

/**
 * Looks for what someone typed or pasted. Words are looked for in the sender, subject and text, with a month or without.
 * A link to one email leads straight to it: Gmail's number for the conversation or the email, a Message-ID, or the folder and
 * number of other webmail. Several links are followed together. A link is read for what it holds and never opened.
 */
export async function lookForMail(db: Db, secret: string, personId: string, input: string, month: string | null, deps: LookDeps): Promise<Looked> {
  checkAsked(input)
  const links = askedIn(input).slice(0, MOST_FOUND)
  const others = (await db.select({ id: mailboxes.id, host: mailboxes.host }).from(mailboxes).where(eq(mailboxes.personId, personId))).filter(b => !isGoogle(b.host))
  /** The links a mailbox was asked about, and the ones some mailbox has. The first mailbox that has one is where it is kept from. */
  const tried = new Set<number>()
  const got = new Set<number>()
  const result = await look(db, secret, personId, (box, gmail) => links.flatMap((link, i): Ask[] => {
    if (got.has(i)) return []
    const one = (query: MailQuery, folder?: string): Ask[] => {
      tried.add(i)
      return [{ period: null, queries: [query], match: () => { got.add(i); return { likely: true, rank: 1, fits: true } }, ...(folder ? { only: folder } : {}) }]
    }
    switch (link.kind) {
      case 'unknown': return []
      case 'words':
        tried.add(i)
        return [{ period: null, queries: wordsQueries(link.words, month, gmail), match: anything }]
      case 'messageId': return one({ messageId: link.id })
      // The account in a Gmail address says nothing about which mailbox it is, so every Gmail mailbox is asked.
      case 'gmailThread': return gmail ? one({ gmailThread: link.id }) : []
      case 'gmailMessage': return gmail ? one({ gmailMessage: link.id }) : []
      // The number means something only to the mail server behind that webmail: the one named alike, or the only one that is not Gmail.
      case 'roundcube': return sameSite(link.host, box.host) || (others.length === 1 && others[0]?.id === box.id) ? one({ uid: link.uid }, link.folder) : []
    }
  }), deps)
  links.forEach((link, i) => {
    if (link.kind === 'unknown') result.misses.noId++
    else if (!tried.has(i)) result.misses.noMailbox += result.stuck.length ? 0 : 1
    else if (link.kind !== 'words' && !got.has(i)) result.misses.notFound++
  })
  return result
}

const MAX_SHOWN = 6000

/** What one email found says, for someone who wants to look before keeping it. Shown to its owner and sent nowhere. */
export async function peekFound(db: Db, secret: string, personId: string, ref: FoundRef, withMail: WithMail): Promise<{ text: string, files: { name: string, locked: boolean }[] }> {
  const box = found((await db.select().from(mailboxes).where(and(eq(mailboxes.id, ref.mailboxId), eq(mailboxes.personId, personId))))[0], 'mailbox')
  let source: Uint8Array | null
  try {
    source = await withMail({ host: box.host, address: box.address, password: decryptText(box.encryptedPassword, secret) }, async (mail) => {
      const { uidValidity, messages } = await mail.find(ref.folder, { uid: ref.uid }, 1)
      return uidValidity === ref.uidValidity && messages.length ? mail.open(ref.folder, ref.uid) : null
    })
  }
  catch (error) { throw error instanceof MailFailed ? refuse(PROBLEMS[error.why]) : error }
  if (!source) throw refuse('This email is no longer in the mailbox.')
  const { text, files } = await openMail(source, await passwordsFor(db, secret, personId))
  return { text: maskAccounts(text).slice(0, MAX_SHOWN), files: files.map(({ name, locked }) => ({ name, locked })) }
}

/** A sender whose mail was kept though nothing about it says tax, with the rule that would pick it up from now on. */
export interface PickOffer { mailboxId: string, sender: string, senderName: string | null, words: string | null, what: MailWhat }
export type FoundKept = KeepResult & {
  /** Already in Records before, so nothing was added for them. */
  already: number
  offers: PickOffer[]
}

/** What is known of an email a search found, from before it is kept: enough to offer picking its sender up from now on. */
export interface FoundHead { mailboxId: string, address: string, from: string, subject: string, what: MailWhat, /** Nothing about it says tax, and it is not money received. */ missed: boolean }
export interface FoundReady { ids: string[], heads: Record<string, FoundHead>, already: number, gone: number }

/**
 * Puts emails a search found on the list to be kept, the way the hourly check lists them. One that was set aside before goes back
 * on it, and one whose files are in Records already is left as it is. `pay` says they were looked for as payslips.
 */
export async function listFound(db: Db, secret: string, personId: string, refs: FoundRef[], pay: boolean, withMail: WithMail): Promise<FoundReady> {
  const boxes = await db.select().from(mailboxes).where(eq(mailboxes.personId, personId))
  const ready: FoundReady = { ids: [], heads: {}, already: 0, gone: 0 }
  for (const [mailboxId, own] of Map.groupBy(refs, r => r.mailboxId)) {
    const box = found(boxes.find(b => b.id === mailboxId), 'mailbox')
    let mails: (MailSummary | null)[]
    try {
      mails = await withMail({ host: box.host, address: box.address, password: decryptText(box.encryptedPassword, secret) }, async (mail) => {
        const fetched: (MailSummary | null)[] = []
        for (const ref of own) {
          const { uidValidity, messages } = await mail.find(ref.folder, { uid: ref.uid }, 1)
          fetched.push(uidValidity === ref.uidValidity ? messages[0] ?? null : null)
        }
        return fetched
      })
    }
    catch (error) {
      throw error instanceof MailFailed ? refuse(PROBLEMS[error.why]) : error
    }
    for (const [i, ref] of own.entries()) {
      const mail = mails[i]
      if (!mail) {
        ready.gone++
        continue
      }
      const messageKey = keyOf(box, ref.folder, ref.uidValidity, mail)
      // A bank's notice of money received is kept as that when someone looked for it, though the hourly check may no longer pick such mail up.
      const what: MailWhat = pay ? 'pay' : moneyReceived(mail) ? 'credit' : likelyTax(mail) ?? 'receipt'
      const find: Find = {
        folder: ref.folder, uid: mail.uid, uidValidity: ref.uidValidity, messageId: mail.messageId, from: mail.from.slice(0, 300), subject: mail.subject.slice(0, 300),
        what, vendor: null, totalSen: null, reliefCode: null, files: mail.attachments.length, locked: false,
      }
      const content = encryptText(JSON.stringify(find), secret)
      const [row] = await db.select().from(mailFinds).where(and(eq(mailFinds.personId, personId), eq(mailFinds.messageKey, messageKey)))
      if (row && (row.status === 'kept' || row.status === 'reading')) {
        ready.already++
        continue
      }
      // Asking for it by name is a decision to have it, so one set aside before goes back to waiting and is kept from there.
      const id = row
        ? (await db.update(mailFinds).set({ status: 'waiting', handledAt: null, documentIds: [], content: row.content ?? content }).where(eq(mailFinds.id, row.id)).returning({ id: mailFinds.id }))[0]?.id
        : (await db.insert(mailFinds).values({ mailboxId, personId, messageKey, sentOn: mail.sentOn, content }).onConflictDoNothing().returning({ id: mailFinds.id }))[0]?.id
      if (!id) continue
      ready.ids.push(id)
      ready.heads[id] = { mailboxId: box.id, address: box.address, from: mail.from.slice(0, 300), subject: mail.subject.slice(0, 300), what, missed: likelyTax(mail) === null && !moneyReceived(mail) }
    }
  }
  return ready
}

/** Mail the signs do not recognise will be missed again next month, unless its sender is always picked up. One offer for each such sender among the emails kept. */
export async function pickOffers(db: Db, heads: Record<string, FoundHead>, kept: string[]): Promise<PickOffer[]> {
  const own = kept.flatMap(id => heads[id] ?? [])
  if (!own.length) return []
  const picks = await db.select().from(mailPicks).where(inArray(mailPicks.mailboxId, [...new Set(own.map(h => h.mailboxId))]))
  const missed = own.filter((head) => {
    const sender = senderOf(head.from)
    // Never for money received from a bank: most of it is not income, so it is looked for one at a time.
    return head.missed && sender.includes('@') && sender !== head.address && !picks.some(p => p.mailboxId === head.mailboxId && p.sender === sender)
  })
  return [...Map.groupBy(missed, m => `${m.mailboxId} ${senderOf(m.from)}`).values()].map((same): PickOffer => {
    const { mailboxId, from, what } = same[0]!
    return { mailboxId, senderName: nameOf(from), what, ...pickFor(senderOf(from), same.map(o => o.subject)) }
  })
}

/**
 * Keeps emails a search found, the way emails from the list are kept. One that was set aside before is kept after all,
 * and one whose files are in Records already is left as it is. `pay` says they were looked for as payslips.
 */
export async function keepFound(db: Db, vault: Vault, personId: string, refs: FoundRef[], pay: boolean, deps: KeepDeps): Promise<FoundKept> {
  const { ids, heads, already, gone } = await listFound(db, vault.key, personId, refs, pay, deps.withMail)
  const kept: KeepResult = ids.length ? await keepFinds(db, vault, ids, deps) : { kept: [], gone: 0, locked: 0, toRead: [], elsewhere: [], years: [], received: [] }
  return { ...kept, gone: kept.gone + gone, already, offers: await pickOffers(db, heads, kept.kept) }
}
