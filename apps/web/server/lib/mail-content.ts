import PostalMime from 'postal-mime'
import { pdfLock, pdfText } from './pdf-text'
import { sniff } from './sniff'
import { summaryPdf } from './summary-pdf'

export interface MailFile { name: string, bytes: Buffer, text: string | null, locked: boolean }
export interface OpenedMail { from: string, subject: string, date: string | null, text: string, files: MailFile[] }

const MAX_HTML = 2_000_000
const MAX_FILES = 10
/** Logos and signature pictures are smaller than any photo of a receipt. */
const MIN_PHOTO = 30_000
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', ringgit: 'RM' }

const character = (code: number): string => code > 0 && code <= 0x10FFFF && !(code >= 0xD800 && code <= 0xDFFF) ? String.fromCodePoint(code) : ''

/** The words of an email without its layout. Nothing in it is fetched or run. */
export function htmlText(html: string): string {
  return html.slice(0, MAX_HTML)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/(?:td|th)\s*>/gi, ' ')
    .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6]|\/table)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, (all, dec: string | undefined, hex: string | undefined, name: string | undefined) =>
      dec ? character(Number(dec)) : hex ? character(parseInt(hex, 16)) : ENTITIES[name?.toLowerCase() ?? ''] ?? all)
    .split('\n').map(line => line.replace(/[\s\u200B-\u200F\u034F\uFEFF]+/g, ' ').trim()).filter(Boolean).join('\n')
}

/** `opened` hears each password that opened a file. The files themselves never carry it. */
export async function openMail(source: Uint8Array, passwords: string[] = [], opened?: (password: string) => void): Promise<OpenedMail> {
  const mail = await PostalMime.parse(source, { attachmentEncoding: 'arraybuffer' })
  const files: MailFile[] = []
  for (const { filename, content, disposition, related } of mail.attachments) {
    if (files.length === MAX_FILES || typeof content === 'string') continue
    const bytes = Buffer.from(content instanceof Uint8Array ? content : new Uint8Array(content))
    const mime = sniff(bytes)
    if (!mime || (mime !== 'application/pdf' && (related || disposition === 'inline' || bytes.length < MIN_PHOTO))) continue
    const lock = mime === 'application/pdf' ? await pdfLock(bytes, passwords) : 'open'
    if (typeof lock === 'object') opened?.(lock.password)
    const text = mime === 'application/pdf' && lock !== 'locked' ? await pdfText(bytes, lock === 'open' ? undefined : lock.password) : null
    files.push({ name: filename || (mime === 'application/pdf' ? 'Attachment.pdf' : 'Photo'), bytes, text, locked: lock === 'locked' })
  }
  const plain = mail.text?.trim() ?? ''
  const html = mail.html ? htmlText(mail.html) : ''
  const from = mail.from && 'address' in mail.from ? [mail.from.name, mail.from.address && `<${mail.from.address}>`].filter(Boolean).join(' ') : ''
  return { from, subject: mail.subject ?? '', date: mail.date ?? null, text: html.length > plain.length ? html : plain, files }
}

const MAX_PRINTED = 40_000

/** An email that is itself the receipt, as a file that can be kept. */
export const mailPdf = ({ from, subject, text }: OpenedMail, sentOn: string): Buffer => summaryPdf(subject || 'Email', [
  { kind: 'title', text: subject || 'Email' },
  { kind: 'note', text: `From: ${from}` },
  { kind: 'note', text: `Sent: ${sentOn}` },
  { kind: 'heading', text: 'Email' },
  ...text.slice(0, MAX_PRINTED).split('\n').filter(line => line.trim()).map(line => ({ kind: 'note' as const, text: line })),
])
