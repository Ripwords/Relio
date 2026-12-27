/**
 * What a pasted link to one email, or what was typed in its place, holds for a mail server to go by.
 * A link is only ever read. Nothing here, and nothing that uses it, opens the address.
 */
export type MailLink =
  /** Gmail's number for a conversation, in decimal, as its mail server takes it. */
  | { kind: 'gmailThread', id: string }
  /** Gmail's number for one email. */
  | { kind: 'gmailMessage', id: string }
  /** One email by its number in a folder, in Roundcube and other webmail that writes links that way. */
  | { kind: 'roundcube', host: string, folder: string, uid: number }
  | { kind: 'messageId', id: string }
  | { kind: 'words', words: string }
  /** A link with nothing in it that points to an email. */
  | { kind: 'unknown' }

/** The last part of a Gmail address is a number written with these 40 letters, which stands for a short text when written in base 64. */
const GMAIL_LETTERS = 'BCDFGHJKLMNPQRSTVWXZbcdfghjklmnpqrstvwxz'
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** The text a Gmail link's last part stands for, such as "f:1234" or "msg-f:1234". Null when it is not written that way. */
export function gmailTokenText(token: string): string | null {
  if (token.length < 8 || token.length > 80) return null
  let number = 0n
  for (const letter of token) {
    const at = GMAIL_LETTERS.indexOf(letter)
    if (at < 0) return null
    number = number * 40n + BigInt(at)
  }
  let base64 = ''
  for (; number > 0n; number /= 64n) base64 = BASE64[Number(number % 64n)] + base64
  try { return atob(base64) }
  catch { return null }
}

/** Gmail writes a conversation as "f:" or "thread-f:" and one email as "msg-f:", each before its number. */
function gmailId(text: string | null): MailLink | null {
  const thread = /^(?:thread-)?f:(\d{6,20})$/.exec(text ?? '')
  if (thread) return { kind: 'gmailThread', id: thread[1]! }
  const message = /^msg-f:(\d{6,20})$/.exec(text ?? '')
  return message ? { kind: 'gmailMessage', id: message[1]! } : null
}

const messageIdIn = (text: string): string | null => {
  const id = /rfc822msgid:\s*<?([^\s<>]+@[^\s<>]+)>?/i.exec(text)?.[1] ?? /^<([^\s<>]+@[^\s<>]+)>$/.exec(text.trim())?.[1]
  return id ? `<${id}>` : null
}
const decoded = (part: string): string => {
  try { return decodeURIComponent(part.replace(/\+/g, ' ')) }
  catch { return part }
}
/** Older Gmail links carry the conversation's number as sixteen hex digits. */
const fromHex = (hex: string): MailLink => ({ kind: 'gmailThread', id: BigInt(`0x${hex}`).toString() })

function gmailLink(url: URL): MailLink {
  const named = gmailId(url.searchParams.get('permmsgid')) ?? gmailId(url.searchParams.get('permthid'))
  if (named) return named
  const th = url.searchParams.get('th')
  if (th && /^[0-9a-f]{16}$/i.test(th)) return fromHex(th)
  const parts = url.hash.replace(/^#/, '').split('?')[0]!.split('/').filter(Boolean)
  const last = parts.at(-1) ?? ''
  if (parts.length > 1) {
    const id = gmailId(gmailTokenText(last)) ?? gmailId(decoded(last))
    if (id) return id
    if (/^[0-9a-f]{16}$/i.test(last)) return fromHex(last)
  }
  // A search link without a usable number still says what was searched for.
  if (parts[0] === 'search' && parts[1]) {
    const said = decoded(parts[1]).trim()
    const inside = messageIdIn(said)
    return inside ? { kind: 'messageId', id: inside } : said ? { kind: 'words', words: said } : { kind: 'unknown' }
  }
  return { kind: 'unknown' }
}

/** Copying from an address bar or a phone can bring marks nobody sees, which would cut a link in two or spoil its last part. */
const seen = (text: string): string => text.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
/** What was typed, cut at spaces and where one link runs into the next. */
const cut = (text: string): string[] => seen(text).split(/\s+|(?=https?:\/\/)/i)

export function parseMailLink(input: string): MailLink {
  const text = seen(input).trim()
  const id = messageIdIn(text)
  if (!/^https?:\/\//i.test(text)) return id ? { kind: 'messageId', id } : { kind: 'words', words: text }
  let url: URL
  try { url = new URL(text) }
  catch { return { kind: 'unknown' } }
  if (url.hostname === 'mail.google.com') return gmailLink(url)
  const uid = Number(url.searchParams.get('_uid'))
  const folder = url.searchParams.get('_mbox')
  if (folder && Number.isInteger(uid) && uid > 0) return { kind: 'roundcube', host: url.hostname.toLowerCase(), folder, uid }
  return { kind: 'unknown' }
}

/** The links in what was typed or pasted, also when several were pasted with nothing between them. */
export const linksIn = (text: string): string[] => cut(text).filter(part => /^https?:\/\/\S+/i.test(part))

/** Whether a message is nothing but links to email, such as one pasted from webmail: then it is something to fetch and not something to say. */
export function onlyMailLinks(text: string): boolean {
  const links = linksIn(text)
  const rest = cut(text).filter(part => part && !/^https?:\/\//i.test(part))
  return links.length > 0 && !rest.length && links.every((link) => {
    const kind = parseMailLink(link).kind
    return kind !== 'unknown' && kind !== 'words' || /^https?:\/\/mail\.google\.com\//i.test(link)
  })
}

/**
 * What to look for, from what was typed: every link on its own when it is all links, and otherwise the whole of it as words
 * or as one Message-ID.
 */
export function asked(input: string): MailLink[] {
  const links = linksIn(input)
  const rest = cut(input).filter(part => part && !/^https?:\/\//i.test(part))
  return links.length && !rest.length ? links.map(parseMailLink) : [parseMailLink(input)]
}

/** Whether a link is one to fetch from a mailbox: it names an email, or it is a Gmail address at all. */
export function isMailLink(link: string): boolean {
  const { kind } = parseMailLink(link)
  return (kind !== 'unknown' && kind !== 'words') || /^https?:\/\/mail\.google\.com\//i.test(link)
}

/** Why a pasted link led to no email, one short line for each reason. */
export function missLines({ noId, noMailbox, notFound }: { noId: number, noMailbox: number, notFound: number }): string[] {
  const said = (n: number, one: string, many: string): string | null => n === 0 ? null : n === 1 ? one : `${n} ${many}`
  return [
    said(noId, 'That link does not point to one email.', 'of the links do not point to one email.'),
    said(noMailbox, 'No connected mailbox can open that link.', 'of the links are for a mailbox that is not connected.'),
    said(notFound, 'The email in that link was not found in your mailboxes.', 'of the emails in those links were not found in your mailboxes.'),
  ].filter(line => line !== null)
}

export type TextPiece = { text: string } | { link: string, /** A link to an email, which holds a private number of the mailbox. */ mail: boolean }

const LINK = /https?:\/\/\S+?(?=https?:\/\/|\s|$)/gi
/** What ends a sentence is not part of a link written before it. */
const TAIL = /[.,;:!?)\]>'"]+$/

/** What was typed, as words and links in the order they came. */
export function piecesOf(typed: string): TextPiece[] {
  const text = seen(typed)
  const pieces: TextPiece[] = []
  let at = 0
  for (const match of text.matchAll(LINK)) {
    const link = match[0].replace(TAIL, '')
    if (match.index > at) pieces.push({ text: text.slice(at, match.index) })
    pieces.push({ link, mail: isMailLink(link) })
    at = match.index + link.length
  }
  if (at < text.length) pieces.push({ text: text.slice(at) })
  return pieces
}

/** Whose webmail a link is from, for a short label in place of the address. */
export function webmailOf(link: string): string {
  try {
    const { hostname } = new URL(link)
    return hostname === 'mail.google.com' ? 'Gmail' : hostname
  }
  catch { return 'webmail' }
}

/** What stands for a link to an email wherever the link itself must not go, such as to an AI service. */
export const linkName = (n: number): string => `[email link ${n}]`

/** The links to emails in these texts, each with its number, counted from one in the order they were written. */
export function mailLinkNumbers(texts: readonly string[]): Map<string, number> {
  const numbers = new Map<string, number>()
  for (const piece of texts.flatMap(piecesOf)) if ('link' in piece && piece.mail && !numbers.has(piece.link)) numbers.set(piece.link, numbers.size + 1)
  return numbers
}

/** The text with each link to an email replaced by what stands for it. `name` gives the words for a link, by its number. */
export const withoutMailLinks = (text: string, numbers: ReadonlyMap<string, number>, name: (n: number) => string = linkName): string =>
  piecesOf(text).map(piece => 'text' in piece ? piece.text : piece.mail ? name(numbers.get(piece.link) ?? 0) : piece.link).join('')
