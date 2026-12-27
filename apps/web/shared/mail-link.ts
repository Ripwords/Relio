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

export function parseMailLink(input: string): MailLink {
  const text = input.trim()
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
export const linksIn = (text: string): string[] => text.split(/\s+|(?=https?:\/\/)/i).filter(part => /^https?:\/\/\S+/i.test(part))

/** Whether a message is nothing but links to email, such as one pasted from webmail: then it is something to fetch and not something to say. */
export function onlyMailLinks(text: string): boolean {
  const links = linksIn(text)
  const rest = text.split(/\s+|(?=https?:\/\/)/i).filter(part => part && !/^https?:\/\//i.test(part))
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
  const rest = input.split(/\s+|(?=https?:\/\/)/i).filter(part => part && !/^https?:\/\//i.test(part))
  return links.length && !rest.length ? links.map(parseMailLink) : [parseMailLink(input)]
}
