import { PDFDocument } from '@napi-rs/canvas'
import { MailFailed, type MailReader, type MailSummary, type WithMail } from '../server/lib/mail'

export function pdf(line: string): Buffer {
  const doc = new PDFDocument()
  const page = doc.beginPage(595, 842)
  page.font = '14px Helvetica'
  page.fillText(line, 40, 60)
  doc.endPage()
  return doc.close()
}

/** One line of text under another, as a bank's advice is laid out. */
export function pdfOf(lines: string[]): Buffer {
  const doc = new PDFDocument()
  const page = doc.beginPage(595, 842)
  page.font = '12px Helvetica'
  lines.forEach((line, i) => page.fillText(line, 40, 60 + i * 20))
  doc.endPage()
  return doc.close()
}

export interface Sent { from?: string, to?: string, subject: string, date?: string, id?: string | null, body?: string, file?: { name: string, bytes: Buffer }, second?: { name: string, bytes: Buffer } }
export function eml({ from = 'Shop <shop@example.com>', to = 'me@example.org', subject, id = `<${subject}@example.com>`, body = 'Hello', file, second }: Sent): Buffer {
  const head = [`From: ${from}`, `To: ${to}`, `Subject: ${subject}`, ...(id ? [`Message-ID: ${id}`] : []), 'MIME-Version: 1.0']
  const text = ['Content-Type: text/plain; charset=utf-8', '', body]
  if (!file) return Buffer.from([...head, ...text].join('\r\n'))
  return Buffer.from([
    ...head, 'Content-Type: multipart/mixed; boundary=XX', '', '--XX', ...text, '--XX',
    ...[file, ...(second ? [second] : [])].flatMap(({ name, bytes }, i) => [
      ...(i ? ['--XX'] : []), `Content-Type: application/pdf; name="${name}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${name}"`, '',
      bytes.toString('base64').replace(/.{76}/g, '$&\r\n'),
    ]), '--XX--', '',
  ].join('\r\n'))
}

/** A mailbox in memory that keeps count of which emails were opened. */
export class FakeMail {
  folders: Record<string, { uidValidity: string, mail: Sent[] }> = { INBOX: { uidValidity: '1', mail: [] } }
  fails: 'signIn' | 'unreachable' | null = null
  opened: string[] = []
  /** What a look through an earlier year was shown, to see that nothing is listed twice. */
  listed: string[] = []
  signIns = 0
  private find = (path: string, uid: number) => this.folders[path]?.mail[uid - 1]
  private source = (sent: Sent): Buffer => { this.opened.push(sent.subject); return eml(sent) }
  private summary = (sent: Sent, i: number): MailSummary => ({
    uid: i + 1, messageId: sent.id === undefined ? `<${sent.subject}@example.com>` : sent.id, from: sent.from ?? 'Shop <shop@example.com>',
    to: [sent.to ?? 'me@example.org'], subject: sent.subject, sentOn: sent.date ?? '2026-03-04', attachments: sent.file ? [sent.file.name] : [],
  })

  reader: MailReader = {
    folders: async () => Object.keys(this.folders),
    newSince: async (path, mark, since) => {
      const { uidValidity, mail } = this.folders[path]!
      const from = mark?.uidValidity === uidValidity ? mark.lastUid : 0
      return { uidValidity, lastUid: Math.max(from, mail.length), messages: mail.map(this.summary).filter(m => m.uid > from && m.sentOn >= since) }
    },
    within: async (path, mark, { since, before }, most) => {
      const { uidValidity, mail } = this.folders[path]!
      const from = mark?.uidValidity === uidValidity ? mark.lastUid : 0
      const all = mail.map(this.summary).filter(m => m.uid > from && m.sentOn >= since && m.sentOn < before)
      const messages = all.slice(0, most)
      this.listed.push(...messages.map(m => m.subject))
      return { uidValidity, messages, reached: messages.at(-1)?.uid ?? from, more: all.length > most }
    },
    open: async (path, uid) => { const sent = this.find(path, uid); return sent ? this.source(sent) : null },
    openById: async (id) => {
      const sent = Object.values(this.folders).flatMap(f => f.mail).find((m, i) => this.summary(m, i).messageId === id)
      return sent ? this.source(sent) : null
    },
    everyFolder: async () => Object.keys(this.folders),
    gmail: false,
    find: async () => ({ uidValidity: '', messages: [], more: false }),
  }

  with: WithMail = async (_account, use) => {
    this.signIns++
    if (this.fails) throw new MailFailed(this.fails)
    return use(this.reader)
  }
}
