import { ImapFlow, type FetchMessageObject, type ListResponse, type MessageStructureObject, type SearchObject } from 'imapflow'
import type { MailHeader } from './mail-rules'
import type { MailQuery } from './mail-search'

export interface MailAccount { host: string, address: string, password: string }
export interface MailSummary extends MailHeader { uid: number, messageId: string | null, to: string[], sentOn: string }
export interface FolderMark { uidValidity: string, lastUid: number }

export interface MailReader {
  folders(): Promise<string[]>
  /** New mail in a folder, oldest first, and where to go on from next time. */
  newSince(path: string, mark: FolderMark | null, since: string): Promise<FolderMark & { messages: MailSummary[] }>
  /**
   * Mail received from one day up to, but not on, another, oldest first and at most so many at a time.
   * `reached` is where to go on from, and `more` says whether there is anything left after it.
   */
  within(path: string, mark: FolderMark | null, days: { since: string, before: string }, most: number): Promise<{ uidValidity: string, messages: MailSummary[], reached: number, more: boolean }>
  open(path: string, uid: number): Promise<Uint8Array | null>
  /** Looks in every folder, because mail gets moved. */
  openById(messageId: string): Promise<Uint8Array | null>
  /** Every folder that can be opened, also the ones a check leaves out. For a search someone asked for. */
  everyFolder(): Promise<string[]>
  /** Whether the server understands Gmail's own search words. */
  gmail: boolean
  /** The newest mail in a folder that fits, oldest first and at most so many. A folder or a question the server refuses finds nothing. */
  find(path: string, query: MailQuery, most: number): Promise<{ uidValidity: string, messages: MailSummary[], more: boolean }>
}
export type WithMail = <T>(account: MailAccount, use: (mail: MailReader) => Promise<T>) => Promise<T>

export class MailFailed extends Error {
  constructor(readonly why: 'signIn' | 'unreachable') {
    super(why)
    this.name = 'MailFailed'
  }
}

export interface Days { since: string, before?: string }
const shifted = (date: string, by: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10)

const MAX_MESSAGE = 30 * 1024 * 1024
const NOT_READ = new Set(['\\Sent', '\\Drafts', '\\Junk', '\\Trash', '\\Flagged', '\\Important'])

/** Gmail keeps one folder with everything but spam and the bin, so the others would only repeat it. */
export function foldersToRead(list: Pick<ListResponse, 'path' | 'specialUse' | 'flags'>[]): string[] {
  const open = list.filter(f => !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent'))
  const all = open.find(f => f.specialUse === '\\All')
  return all ? [all.path] : open.filter(f => !NOT_READ.has(f.specialUse ?? '')).map(f => f.path)
}

/** Where someone's own search looks: everything that can be opened. Gmail's folder with everything stands for its labels, and the bin and spam are added to it. */
export function foldersToSearch(list: Pick<ListResponse, 'path' | 'specialUse' | 'flags'>[]): string[] {
  const open = list.filter(f => !f.flags.has('\\Noselect') && !f.flags.has('\\NonExistent') && f.specialUse !== '\\Drafts')
  const all = open.find(f => f.specialUse === '\\All')
  return (all ? [all, ...open.filter(f => f.specialUse === '\\Junk' || f.specialUse === '\\Trash')] : open).map(f => f.path)
}

/** A question in the mail server's terms. Days are asked a day wide on each side, as its clock may not be Malaysia's. */
export function toSearch({ from, subject, text, since, before, messageId, uid, raw, gmailThread, gmailMessage, any }: MailQuery): SearchObject {
  const days = since ? searchDays({ since, before }) : before ? { before: shifted(before, 1) } : {}
  return {
    ...(from ? { from } : {}), ...(subject ? { subject } : {}), ...(text ? { text } : {}), ...days,
    ...(messageId ? { header: { 'message-id': messageId } } : {}), ...(uid ? { uid: String(uid) } : {}), ...(raw ? { gmraw: raw } : {}),
    // Sent as X-GM-THRID and X-GM-MSGID to a server with Gmail's extension.
    ...(gmailThread ? { threadId: gmailThread } : {}), ...(gmailMessage ? { emailId: gmailMessage } : {}),
    ...(any?.length ? { or: any.map(toSearch) } : {}),
  }
}

export function fileNames(part: MessageStructureObject | undefined): string[] {
  if (!part) return []
  const name = part.dispositionParameters?.filename ?? part.parameters?.name
  return [...(name ? [name] : []), ...(part.childNodes ?? []).flatMap(fileNames)]
}

const day = (date: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(date)


/** A mail server counts days by its own clock, which can be most of a day from Malaysia's. Asking for a day more on each side misses nothing. */
export const searchDays = ({ since, before }: Days): Days => ({ since: shifted(since, -1), ...(before ? { before: shifted(before, 1) } : {}) })

/** Whether an email arrived within these days in Malaysia, which is what a tax year goes by. */
export function receivedIn(received: Date | string | undefined, { since, before }: Days): boolean {
  if (!received) return true
  const on = day(new Date(received))
  return on >= since && (!before || on < before)
}

function summaryOf({ uid, envelope, internalDate, bodyStructure }: FetchMessageObject): MailSummary {
  const from = envelope?.from?.[0]
  const received = internalDate ? new Date(internalDate) : new Date()
  const written = new Date(envelope?.date ?? NaN)
  // A date that is missing, broken or in the future is the sender's mistake.
  const sent = written <= received ? written : received
  return {
    uid, messageId: envelope?.messageId ?? null, subject: envelope?.subject ?? '',
    from: [from?.name, from?.address && `<${from.address.toLowerCase()}>`].filter(Boolean).join(' '),
    to: (envelope?.to ?? []).flatMap(a => a.address ? [a.address.toLowerCase()] : []),
    sentOn: day(sent), attachments: fileNames(bodyStructure),
  }
}

function readerFor(client: ImapFlow): MailReader {
  /** EXAMINE, not SELECT: the server itself refuses any change, even marking mail as read. */
  async function inFolder<T>(path: string, use: () => Promise<T>): Promise<T> {
    const lock = await client.getMailboxLock(path, { readOnly: true })
    try { return await use() }
    finally { lock.release() }
  }
  async function source(uid: number): Promise<Uint8Array | null> {
    const about = await client.fetchOne(String(uid), { size: true }, { uid: true })
    if (!about || (about.size ?? 0) > MAX_MESSAGE) return null
    const message = await client.fetchOne(String(uid), { source: true }, { uid: true })
    return message && message.source ? message.source : null
  }
  async function summaries(uids: number[], days: Days): Promise<MailSummary[]> {
    const messages: MailSummary[] = []
    if (uids.length) {
      for await (const message of client.fetch(uids, { envelope: true, internalDate: true, bodyStructure: true }, { uid: true })) {
        if (receivedIn(message.internalDate, days)) messages.push(summaryOf(message))
      }
    }
    return messages.sort((a, b) => a.uid - b.uid)
  }
  const reader: MailReader = {
    folders: async () => foldersToRead(await client.list()),
    newSince: (path, mark, since) => inFolder(path, async () => {
      const box = client.mailbox
      if (!box) throw new MailFailed('unreachable')
      const uidValidity = String(box.uidValidity)
      // Read first, so mail that arrives during the search waits for the next check.
      const upTo = box.uidNext - 1
      const from = mark?.uidValidity === uidValidity ? mark.lastUid : 0
      const uids = (await client.search({ ...searchDays({ since }), ...(from ? { uid: `${from + 1}:*` } : {}) }, { uid: true }) || []).filter(uid => uid > from && uid <= upTo)
      return { uidValidity, lastUid: Math.max(from, upTo), messages: await summaries(uids, { since }) }
    }),
    within: (path, mark, days, most) => inFolder(path, async () => {
      const box = client.mailbox
      if (!box) throw new MailFailed('unreachable')
      const uidValidity = String(box.uidValidity)
      const from = mark?.uidValidity === uidValidity ? mark.lastUid : 0
      // The mail server picks out the days, so a full mailbox is never listed whole.
      const uids = (await client.search({ ...searchDays(days), ...(from ? { uid: `${from + 1}:*` } : {}) }, { uid: true }) || []).filter(uid => uid > from).sort((a, b) => a - b)
      const some = uids.slice(0, most)
      // Where to go on from does not depend on what could be fetched, or an email deleted in between would be asked for again and again.
      return { uidValidity, messages: await summaries(some, days), reached: some.at(-1) ?? from, more: uids.length > some.length }
    }),
    open: (path, uid) => inFolder(path, () => source(uid)),
    async openById(messageId) {
      for (const path of await reader.folders()) {
        const bytes = await inFolder(path, async () => {
          const [uid] = await client.search({ header: { 'message-id': messageId } }, { uid: true }) || []
          return uid ? source(uid) : null
        })
        if (bytes) return bytes
      }
      return null
    },
    everyFolder: async () => foldersToSearch(await client.list()),
    gmail: client.capabilities.has('X-GM-EXT-1'),
    async find(path, query, most) {
      try {
        return await inFolder(path, async () => {
          const box = client.mailbox
          if (!box) throw new MailFailed('unreachable')
          const uids = (await client.search(toSearch(query), { uid: true }) || []).sort((a, b) => b - a)
          const some = uids.slice(0, most)
          return { uidValidity: String(box.uidValidity), messages: await summaries(some, { since: query.since ?? '0000-01-01', ...(query.before ? { before: query.before } : {}) }), more: uids.length > some.length }
        })
      }
      catch (error) {
        // A server that cannot search a folder, or does not know a way of asking, has found nothing there. A lost connection is another matter.
        if (error instanceof MailFailed || !client.usable) throw new MailFailed('unreachable')
        return { uidValidity: '', messages: [], more: false }
      }
    },
  }
  return reader
}

const refusedSignIn = (error: unknown): boolean => error instanceof Error && 'authenticationFailed' in error && error.authenticationFailed === true

export const withMail: WithMail = async ({ host, address, password }, use) => {
  const client = new ImapFlow({
    host, port: 993, secure: true, auth: { user: address, pass: password }, logger: false, disableAutoIdle: true,
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 180_000,
  })
  // A dropped connection also rejects the call in progress. Without a listener it would stop the server.
  client.on('error', () => {})
  try { await client.connect() }
  catch (error) {
    client.close()
    throw new MailFailed(refusedSignIn(error) ? 'signIn' : 'unreachable')
  }
  try { return await use(readerFor(client)) }
  catch (error) {
    if (!client.usable) throw new MailFailed('unreachable')
    throw error
  }
  finally { await client.logout().catch(() => client.close()) }
}
