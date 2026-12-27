import { and, eq, inArray } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documentPay, documents, incomeSources, mailFinds } from '../../db/schema'
import type { FetchedEmail, FetchedLink, FetchResult, FindResult } from '../../shared/chat'
import { missLines, parseMailLink } from '../../shared/mail-link'
import { monthName } from '../../shared/months'
import type { AskModel } from '../lib/ask-model'
import type { WithMail } from '../lib/mail'
import { refuse } from './common'
import type { Vault } from './documents'
import { keepFound, lookForMail, lookForPayslips, type PickOffer } from './mail-search'
import { nameOf, readFind, readKept, senderOf } from './mailboxes'
import { payslipMonths } from './payslips'

export interface MailContext {
  db: Db
  vault: Vault
  ask: AskModel
  personId: string
  today: string
  /** How the person's mailboxes are reached. Left out where there is no mail to reach. */
  withMail?: WithMail
  /** The links to emails in this conversation, by the number that stands for each. The model is never given the links themselves. */
  links?: ReadonlyMap<number, string>
}

const MOST_LINKS = 10
const monthOf = (period: string): string => `${monthName(Number(period.slice(5)))} ${period.slice(0, 4)}`

function reach({ withMail }: MailContext): WithMail {
  if (!withMail) throw refuse('Email cannot be reached from here.')
  return withMail
}

/** The link the model named: by its number, or as written when it is one the model was shown, which is never one to an email. */
function linkOf(named: string, links: ReadonlyMap<number, string>): string | null {
  const number = /^\[?\s*(?:email\s+link\s*)?(\d+)\s*\]?$/i.exec(named.trim())?.[1]
  if (number) return links.get(Number(number)) ?? null
  return /^https?:\/\/\S+$/i.test(named.trim()) ? named.trim() : null
}

interface StillMissing { job: string, sourceId: string, year: number, months: string[] }
interface ReadAs { readAs: string, received: boolean, missing: StillMissing | null }

/** What the files of one email were read as, in a line, and for a payslip the months of its job that still have none. */
async function readAsOf({ db, personId, today }: MailContext, ids: string[]): Promise<ReadAs> {
  const plain = (readAs: string): ReadAs => ({ readAs, received: false, missing: null })
  if (!ids.length) return plain('Its files were in Records already.')
  const docs = await db.select({ id: documents.id, kind: documents.kind, vendor: documents.vendor }).from(documents).where(and(inArray(documents.id, ids), eq(documents.personId, personId)))
  if (docs.some(d => d.kind === 'transfer')) return { readAs: 'Money received. It waits under Income, Money received, for you to say what it is.', received: true, missing: null }
  const pay = await db.select().from(documentPay).where(inArray(documentPay.documentId, ids))
  const slip = pay.find(p => p.form === 'payslip' && p.period)
  if (slip?.period) {
    const year = Number(slip.period.slice(0, 4))
    const job = (await payslipMonths(db, personId, year, today)).find(j => j.months[Number(slip.period!.slice(5)) - 1]?.documentIds.includes(slip.documentId))
    const [source] = job ? await db.select({ name: incomeSources.name }).from(incomeSources).where(eq(incomeSources.id, job.sourceId)) : []
    if (!job || !source) return plain(`Payslip for ${monthOf(slip.period)}${slip.employer ? ` from ${slip.employer}` : ''}, which matches no job recorded yet.`)
    const months = job.months.flatMap((m, i) => m.state === 'missing' ? [`${year}-${String(i + 1).padStart(2, '0')}`] : [])
    return { readAs: `Payslip for ${source.name}, ${monthOf(slip.period)}.`, received: false, missing: { job: source.name, sourceId: job.sourceId, year, months } }
  }
  const ea = pay.find(p => p.form === 'EA')
  if (ea) return plain(`EA form for ${ea.year}.`)
  const [first] = docs
  if (first?.kind === 'receipt') return plain(first.vendor ? `Receipt from ${first.vendor}.` : 'Receipt.')
  if (first?.kind === 'tax') return plain('Tax letter.')
  if (first?.kind === 'income') return plain('Income document.')
  return plain('Kept in Records. It is not sorted yet.')
}

/**
 * Fetches the emails that pasted links point to from the person's own mailboxes, keeps them the way the email page does,
 * and has their files read. A link is the person's decision about that one email: nothing else is kept. No address is opened.
 */
export async function fetchEmails(context: MailContext, named: string[]): Promise<{ output: FetchResult, told: unknown }> {
  const { db, vault, personId, today, ask } = context
  const withMail = reach(context)
  const links: FetchedLink[] = []
  const offers: PickOffer[] = []
  const missing = new Map<string, StillMissing>()
  for (const link of [...new Set(named)].slice(0, MOST_LINKS)) {
    const miss = (problem: string, action: FetchedLink['action'] = null): void => { links.push({ link, problem, action, emails: [] }) }
    const url = linkOf(link, context.links ?? new Map())
    if (!url) {
      miss('That is not a link in this conversation.')
      continue
    }
    const { kind } = parseMailLink(url)
    if (kind === 'unknown' || kind === 'words') {
      miss(missLines({ noId: 1, noMailbox: 0, notFound: 0 })[0]!)
      continue
    }
    const looked = await lookForMail(db, vault.key, personId, url, null, { withMail, today })
    if (!looked.hits.length) {
      const [stuck] = looked.stuck
      if (stuck?.problem === 'signIn') miss('Relio can no longer sign in to one of your mailboxes, so it was not searched.', 'password')
      else if (stuck) miss('One of your mailboxes could not be reached, so it was not searched.')
      else miss(missLines(looked.misses)[0] ?? 'The email in that link was not found in your mailboxes.', looked.misses.noMailbox ? 'connect' : null)
      continue
    }
    const fresh = looked.hits.filter(h => h.state !== 'kept')
    const kept = fresh.length ? await keepFound(db, vault, personId, fresh.map(h => h.ref), false, { withMail, reads: true, today }) : null
    let unread = 0
    for (const id of kept?.toRead ?? []) unread += (await readKept(db, vault, id, ask, today)).unread
    offers.push(...kept?.offers ?? [])
    const emails: FetchedEmail[] = []
    const about = async (ids: string[]): Promise<Pick<FetchedEmail, 'readAs' | 'received'>> => {
      const { missing: still, ...read } = await readAsOf(context, ids)
      if (still) missing.set(still.sourceId, still)
      return read
    }
    for (const row of kept?.kept.length ? await db.select().from(mailFinds).where(inArray(mailFinds.id, kept.kept)) : []) {
      const { from, subject } = readFind(row.content, vault.key)
      const locked = (kept?.locked ?? 0) > 0
      const read = await about(row.documentIds)
      emails.push({
        findId: row.id, sender: nameOf(from) ?? senderOf(from), subject, sentOn: row.sentOn, state: 'kept', documentId: row.documentIds[0] ?? null, locked, ...read,
        ...(locked ? { readAs: 'Kept in Records. A file is locked: open it in Records to enter its password, and it is read.' }
          : unread && !read.received ? { readAs: 'Kept in Records, but it could not be read. Open it in Records.' } : {}),
      })
    }
    for (const hit of looked.hits.filter(h => h.state === 'kept')) {
      emails.push({ findId: null, sender: hit.senderName ?? hit.sender, subject: hit.subject, sentOn: hit.sentOn, state: 'already', documentId: hit.documentId, locked: false, ...await about(hit.documentId ? [hit.documentId] : []) })
    }
    if (emails.length) links.push({ link, problem: null, action: null, emails })
    else miss(kept?.gone ? 'This email is no longer in the mailbox.' : 'That email was just handled in another window.')
  }
  return {
    output: { links, offers },
    told: {
      links: links.map(l => ({
        link: l.link, ...(l.problem ? { notFetched: l.problem } : {}),
        emails: l.emails.map(e => ({ is: e.state === 'kept' ? 'kept in Records now' : 'already in Records, so nothing was added', readAs: e.readAs })),
      })),
      payslipsStillMissing: [...missing.values()].map(({ job, sourceId, year, months }) => ({ job, sourceId, year, months })),
      note: 'The page shows a card for each email, with Undo. Do not repeat it. Say in one or two sentences what is in now and what is still missing, and offer to look in their email for that.',
    },
  }
}

export interface FindInput { words?: string | null, month?: string | null, payslipMonths?: { sourceId?: string | null, months: string[] } | null }

/** Searches the person's own mailboxes. It keeps nothing: the page lists what was found for the person to tick. */
export async function findInEmail(context: MailContext, { words, month, payslipMonths: slips }: FindInput): Promise<{ output: FindResult, told: unknown }> {
  const { db, vault, personId, today } = context
  const deps = { withMail: reach(context), today }
  let output: FindResult
  if (slips) {
    const jobs = await db.select({ id: incomeSources.id, name: incomeSources.name }).from(incomeSources).where(and(eq(incomeSources.personId, personId), eq(incomeSources.kind, 'job')))
    const job = slips.sourceId ? jobs.find(j => j.id === slips.sourceId) : jobs.length === 1 ? jobs[0] : undefined
    if (!job) throw refuse(jobs.length ? `Which job are the payslips for? ${jobs.map(j => `${j.name} (${j.id})`).join(', ')}.` : 'No job is recorded for this person, so there is no payslip to look for by month. Search by words instead.')
    const months = [...new Set(slips.months)].sort()
    output = { job: { id: job.id, name: job.name, months }, looked: await lookForPayslips(db, vault.key, personId, job.id, months, deps) }
  }
  else {
    const said = words?.trim() ?? ''
    if (!said) throw refuse('Say what to look for: a sender or a word from the subject, or a job and its months.')
    if (/https?:\/\//i.test(said)) throw refuse('A link is fetched with fetch_email, not searched for.')
    output = { job: null, looked: await lookForMail(db, vault.key, personId, said, month ?? null, deps) }
  }
  const { hits, folders, mailboxes, stuck, more } = output.looked
  return {
    output,
    told: {
      found: hits.length, tickedForThePerson: hits.filter(h => h.likely).length, alreadyInRecords: hits.filter(h => h.state === 'kept').length,
      lookedIn: mailboxes ? `${folders} ${folders === 1 ? 'folder' : 'folders'} in ${mailboxes} ${mailboxes === 1 ? 'mailbox' : 'mailboxes'}` : stuck.length ? 'no mailbox: none could be signed in to or reached' : 'no mailbox: none is connected (Settings, Email)',
      mailboxesNotSearched: stuck.length, thereIsMore: more,
      note: 'Nothing was kept. The page lists the emails with tick boxes and one Keep button: the person ticks and presses it. Do not list the emails and do not say anything was kept.',
    },
  }
}
