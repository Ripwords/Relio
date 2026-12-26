import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from '@napi-rs/canvas'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { documents, mailboxes, mailFinds, mailFolders } from '../db/schema'
import { ReadingFailed } from '../server/lib/ai-service'
import type { AskModel } from '../server/lib/ask-model'
import type { JudgeMail, Verdict } from '../server/lib/judge-mail'
import { fileNames, foldersToRead, MailFailed, type MailReader, type MailSummary, type WithMail } from '../server/lib/mail'
import { htmlText, mailPdf, openMail } from '../server/lib/mail-content'
import { likelyTax } from '../server/lib/mail-rules'
import { pdfText } from '../server/lib/pdf-text'
import type { Vault } from '../server/services/documents'
import {
  addMailbox, checkMailbox, dismissFind, keepFind, listFinds, listMailboxes, mailboxesToCheck, MOST_PER_CHECK, removeMailbox, unskipSender,
} from '../server/services/mailboxes'
import { addTaxpayer } from '../server/services/people'
import { yearView } from '../server/services/year'
import { usualHost } from '../shared/mail'
import { emptyTables, RM, testDb } from './db'

const TODAY = '2026-12-26'
const KEY = 'a-test-key-that-is-long-enough-for-this'

function pdf(line: string): Buffer {
  const doc = new PDFDocument()
  const page = doc.beginPage(595, 842)
  page.font = '14px Helvetica'
  page.fillText(line, 40, 60)
  doc.endPage()
  return doc.close()
}

interface Sent { from?: string, to?: string, subject: string, date?: string, id?: string | null, body?: string, file?: { name: string, bytes: Buffer } }
function eml({ from = 'Shop <shop@example.com>', to = 'me@example.org', subject, id = `<${subject}@example.com>`, body = 'Hello', file }: Sent): Buffer {
  const head = [`From: ${from}`, `To: ${to}`, `Subject: ${subject}`, ...(id ? [`Message-ID: ${id}`] : []), 'MIME-Version: 1.0']
  const text = ['Content-Type: text/plain; charset=utf-8', '', body]
  if (!file) return Buffer.from([...head, ...text].join('\r\n'))
  return Buffer.from([
    ...head, 'Content-Type: multipart/mixed; boundary=XX', '', '--XX', ...text, '--XX',
    `Content-Type: application/pdf; name="${file.name}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${file.name}"`, '',
    file.bytes.toString('base64').replace(/.{76}/g, '$&\r\n'), '--XX--', '',
  ].join('\r\n'))
}

/** A mailbox in memory that keeps count of which emails were opened. */
class FakeMail {
  folders: Record<string, { uidValidity: string, mail: Sent[] }> = { INBOX: { uidValidity: '1', mail: [] } }
  fails: 'signIn' | 'unreachable' | null = null
  opened: string[] = []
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
    open: async (path, uid) => { const sent = this.find(path, uid); return sent ? this.source(sent) : null },
    openById: async (id) => {
      const sent = Object.values(this.folders).flatMap(f => f.mail).find((m, i) => this.summary(m, i).messageId === id)
      return sent ? this.source(sent) : null
    },
  }

  with: WithMail = async (_account, use) => {
    if (this.fails) throw new MailFailed(this.fails)
    return use(this.reader)
  }
}

describe('choosing likely mail on the server', () => {
  const guess = (subject: string, attachments: string[] = [], from = 'Someone <a@example.com>') => likelyTax({ from, subject, attachments })
  it('picks out pay, insurance, gifts, receipts and tax letters, in English and Malay', () => {
    expect(guess('Your payslip for March 2026')).toBe('pay')
    expect(guess('Documents', ['Pay_Slip_Mar.pdf'])).toBe('pay')
    expect(guess('Slip Gaji Mac 2026')).toBe('pay')
    expect(guess('Annual premium statement')).toBe('insurance')
    expect(guess('Resit derma anda')).toBe('donation')
    expect(guess('Your order is confirmed')).toBe('receipt')
    expect(guess('Tax Invoice INV-0042')).toBe('receipt')
    expect(guess('CP500 notice')).toBe('tax')
  })
  it('leaves everything else alone', () => {
    expect(guess('Lunch on Friday?')).toBeNull()
    expect(guess('Pull request review requested')).toBeNull()
    expect(guess('Your OTP for payment successful')).toBeNull()
    expect(guess('Weekly newsletter: how to read a receipt')).toBeNull()
    expect(guess('Billing department offsite')).toBeNull()
  })
})

describe('folders and file names', () => {
  const folder = (path: string, specialUse = '', flags: string[] = []) => ({ path, specialUse, flags: new Set(flags) })
  it('reads one folder where the server keeps everything in one', () => {
    expect(foldersToRead([folder('INBOX', '\\Inbox'), folder('[Gmail]', '', ['\\Noselect']), folder('[Gmail]/All Mail', '\\All')])).toEqual(['[Gmail]/All Mail'])
  })
  it('otherwise skips what was sent, drafts, spam and the bin', () => {
    expect(foldersToRead([folder('INBOX', '\\Inbox'), folder('Receipts'), folder('Sent', '\\Sent'), folder('Junk', '\\Junk'), folder('Trash', '\\Trash'), folder('Drafts', '\\Drafts')]))
      .toEqual(['INBOX', 'Receipts'])
  })
  it('finds attachment names at any depth', () => {
    expect(fileNames({ type: 'multipart/mixed', childNodes: [
      { type: 'text/plain' }, { type: 'multipart/related', childNodes: [{ type: 'application/pdf', dispositionParameters: { filename: 'a.pdf' } }] }, { type: 'application/pdf', parameters: { name: 'b.pdf' } },
    ] })).toEqual(['a.pdf', 'b.pdf'])
  })
  it('suggests the usual server for an address', () => {
    expect(usualHost('a@gmail.com')).toBe('imap.gmail.com')
    expect(usualHost('a@Example.com')).toBe('mail.example.com')
    expect(usualHost('a')).toBe('')
  })
})

describe('what is in an email', () => {
  it('keeps the words of a web page and drops its code', () => {
    expect(htmlText('<style>p{color:red}</style><table><tr><td>Total</td><td>RM&nbsp;45.90</td></tr></table><script>alert(1)</script><p>Thank you &amp; bye &#x1F600;</p>'))
      .toBe('Total RM 45.90\nThank you & bye 😀')
  })
  it('opens attached PDFs and passes over a small picture', async () => {
    const mail = await openMail(eml({ subject: 'Pay', file: { name: 'slip.pdf', bytes: pdf('Net pay 5,000.00') } }))
    expect(mail.files.map(f => [f.name, f.locked])).toEqual([['slip.pdf', false]])
    expect(mail.files[0]?.text).toContain('Net pay 5,000.00')
    expect((await openMail(eml({ subject: 'Logo', file: { name: 'logo.png', bytes: Buffer.from('89504e470d0a1a0a00', 'hex') } }))).files).toEqual([])
  })
  it('makes a readable PDF of an email that is itself the receipt', async () => {
    const mail = await openMail(eml({ subject: 'Your receipt', body: 'Laptop\nTotal RM 3,200.00' }))
    const text = await pdfText(mailPdf(mail, '2026-03-04'))
    expect(text).toContain('Your receipt')
    expect(text).toContain('Total RM 3,200.00')
    expect(text).toContain('shop@example.com')
  })
})

describe('a connected mailbox', () => {
  let db: Db
  let vault: Vault
  let me: string
  let box: string
  let mail: FakeMail

  beforeAll(async () => {
    db = await testDb()
    vault = { dir: await mkdtemp(join(tmpdir(), 'relio-mail-')), key: KEY }
  })
  afterAll(() => rm(vault.dir, { recursive: true, force: true }))
  beforeEach(async () => {
    await emptyTables(db)
    mail = new FakeMail()
    me = (await addTaxpayer(db, { name: 'Aida', birthDate: null, gender: null })).id
    box = await addMailbox(db, KEY, { personId: me, address: 'Me@Example.org', host: 'mail.example.org', password: 'secret-pass' }, mail.with, TODAY)
  })

  const inbox = (...sent: Sent[]) => mail.folders.INBOX!.mail.push(...sent)
  const yes: Verdict = { what: 'receipt', vendor: 'Shop', totalSen: RM(3200), reliefCode: 'LIFESTYLE' }
  const judged = (...verdicts: Verdict[]) => {
    const asked: string[] = []
    const judge: JudgeMail = async ({ mail: m }) => { asked.push(m.subject); return verdicts[asked.length - 1] ?? yes }
    return { asked, judge }
  }
  const check = (judge: JudgeMail | null = judged().judge) => checkMailbox(db, KEY, box, { withMail: mail.with, judge, today: TODAY })
  const finds = () => listFinds(db, KEY, me)

  it('is not saved when the server refuses the password, and never keeps the password readable', async () => {
    mail.fails = 'signIn'
    await expect(addMailbox(db, KEY, { personId: me, address: 'b@example.org', host: 'mail.example.org', password: 'wrong' }, mail.with, TODAY)).rejects.toThrow('did not accept')
    const rows = await db.select().from(mailboxes)
    expect(rows.map(r => r.address)).toEqual(['me@example.org'])
    expect(JSON.stringify(rows)).not.toContain('secret-pass')
    expect(JSON.stringify(await listMailboxes(db))).not.toContain(rows[0]!.encryptedPassword)
  })

  it('takes a new password for the same address without starting again', async () => {
    inbox({ subject: 'Receipt 1' })
    await check()
    mail.fails = 'signIn'
    expect((await check())?.problem).toBe('signIn')
    expect((await listMailboxes(db))[0]?.problem).toBe('signIn')
    expect(await mailboxesToCheck(db)).toEqual([])
    mail.fails = null
    expect(await addMailbox(db, KEY, { personId: me, address: 'me@example.org', host: 'mail.example.org', password: 'new' }, mail.with, TODAY)).toBe(box)
    expect((await listMailboxes(db))[0]?.problem).toBeNull()
    expect(await mailboxesToCheck(db)).toEqual([box])
    expect(await check()).toEqual({ found: 0, problem: null })
  })

  it('opens only likely mail from this year, and stores nothing about the rest', async () => {
    inbox({ subject: 'Lunch?' }, { subject: 'Receipt from last year', date: '2025-12-31' }, { subject: 'Receipt A' }, { subject: 'Receipt for a sofa' })
    const { asked, judge } = judged(yes, { what: null, vendor: null, totalSen: null, reliefCode: null })
    expect(await check(judge)).toEqual({ found: 1, problem: null })
    expect(mail.opened).toEqual(['Receipt A', 'Receipt for a sofa'])
    expect(asked).toEqual(['Receipt A', 'Receipt for a sofa'])
    expect(await finds()).toMatchObject([{ subject: 'Receipt A', sender: 'shop@example.com', what: 'receipt', totalSen: RM(3200), sentOn: '2026-03-04' }])
    expect((await finds())[0]?.relief).toBeTruthy()
    expect(await finds()).toHaveLength(1)
    expect(await db.select().from(documents)).toEqual([])
    const stored = JSON.stringify(await db.select().from(mailFinds))
    expect(stored).not.toContain('Receipt A')
    expect(stored).not.toContain('shop@example.com')
  })

  it('goes on from where it stopped, and finds a copy in another folder once', async () => {
    inbox({ subject: 'Receipt A' })
    await check()
    mail.folders.Receipts = { uidValidity: '9', mail: [{ subject: 'Receipt A' }, { subject: 'Receipt B' }] }
    expect((await check())?.found).toBe(1)
    expect((await check())?.found).toBe(0)
    expect(mail.opened).toEqual(['Receipt A', 'Receipt B'])
    // The mail server started its numbering again.
    mail.folders.INBOX!.uidValidity = '2'
    expect((await check())?.found).toBe(0)
    expect((await finds()).map(f => f.subject).sort()).toEqual(['Receipt A', 'Receipt B'])
  })

  it('leaves out what the owner sent to someone else, but not what they sent themselves', async () => {
    inbox({ subject: 'Invoice for a client', from: 'Me <me@example.org>', to: 'client@example.com' }, { subject: 'Receipt I forwarded', from: 'Me <me@example.org>' })
    await check()
    expect((await finds()).map(f => f.subject)).toEqual(['Receipt I forwarded'])
  })

  it('does a limited amount at a time and finishes on the next check', async () => {
    inbox(...Array.from({ length: MOST_PER_CHECK + 5 }, (_, i) => ({ subject: `Receipt ${i}` })))
    expect((await check())?.found).toBe(MOST_PER_CHECK)
    expect((await check())?.found).toBe(5)
    expect(new Set(mail.opened).size).toBe(MOST_PER_CHECK + 5)
  }, 30_000)

  it('stops when the AI service is down and tries the same email next time', async () => {
    inbox({ subject: 'Receipt A' }, { subject: 'Receipt B' })
    let calls = 0
    expect(await check(async () => { if (++calls === 2) throw new ReadingFailed('busy'); return yes })).toEqual({ found: 1, problem: 'ai' })
    expect(await check()).toEqual({ found: 1, problem: null })
    expect(await finds()).toHaveLength(2)
  })

  it('shows an email the AI could not sort rather than losing it', async () => {
    inbox({ subject: 'Payslip March', body: 'Total RM 5,000.00' })
    await check(async () => { throw new ReadingFailed('unreadable') })
    expect(await finds()).toMatchObject([{ what: 'pay', relief: null }])
  })

  it('works without an AI service', async () => {
    inbox({ subject: 'Your receipt', body: 'Laptop\nTotal RM 3,200.00' })
    await check(null)
    expect(await finds()).toMatchObject([{ what: 'receipt', totalSen: RM(3200), vendor: null }])
  })

  it('does not run twice at once, and a check that died does not block for good', async () => {
    inbox({ subject: 'Receipt A' })
    await db.update(mailboxes).set({ busyUntil: new Date(Date.now() + 60_000) }).where(eq(mailboxes.id, box))
    expect(await check()).toBeNull()
    expect((await listMailboxes(db))[0]?.checking).toBe(true)
    await db.update(mailboxes).set({ busyUntil: new Date(Date.now() - 1000) }).where(eq(mailboxes.id, box))
    expect((await check())?.found).toBe(1)
    expect((await listMailboxes(db))[0]?.checking).toBe(false)
  })

  const deps = (ask: AskModel | null = null) => ({ withMail: mail.with, ask, today: TODAY })

  it('keeps the attached file and reads it like an upload', async () => {
    inbox({ subject: 'Your receipt', file: { name: 'receipt.pdf', bytes: pdf('Laptop Total RM 3,200.00') } })
    await check()
    const read: AskModel = async () => ({
      kind: 'receipt', vendor: 'Shop', date: '2026-03-04', total: '3200.00', currency: 'MYR', reliefCode: 'LIFESTYLE', premiums: [], pay: null,
    })
    const kept = await keepFind(db, vault, (await finds())[0]!.id, deps(read))
    expect(kept).toMatchObject({ claims: 1, unread: false })
    expect(await db.select().from(documents)).toMatchObject([{ id: kept.documentIds[0], personId: me, fileName: 'receipt.pdf', year: 2026 }])
    const view = await yearView(db, me, 2026, TODAY)
    expect(view.claims).toMatchObject([{ status: 'suggested' }])
    expect(await finds()).toEqual([])
    // Going over the mailbox again must not bring back what was already decided.
    await db.delete(mailFolders)
    expect((await check())?.found).toBe(0)
  })

  it('keeps the email itself when it has no file, even after it moved folder', async () => {
    inbox({ subject: 'Your receipt', body: 'Laptop\nTotal RM 3,200.00' })
    await check()
    mail.folders.Archive = { uidValidity: '5', mail: mail.folders.INBOX!.mail.splice(0) }
    await keepFind(db, vault, (await finds())[0]!.id, deps())
    expect(await db.select().from(documents)).toMatchObject([{ fileName: 'Your receipt.pdf', mime: 'application/pdf', totalSen: RM(3200) }])
  })

  it('keeps the file when the AI service fails, and says so', async () => {
    inbox({ subject: 'Your receipt', file: { name: 'receipt.pdf', bytes: pdf('Total RM 10.00') } })
    await check()
    expect(await keepFind(db, vault, (await finds())[0]!.id, deps(async () => { throw new ReadingFailed('busy') }))).toMatchObject({ unread: true, claims: 0 })
    expect(await db.select().from(documents)).toHaveLength(1)
  })

  it('leaves the email waiting when it is gone or the server is down', async () => {
    inbox({ subject: 'Your receipt' })
    await check()
    const [{ id } = { id: '' }] = await finds()
    mail.fails = 'unreachable'
    await expect(keepFind(db, vault, id, deps())).rejects.toThrow('could not be reached')
    mail.fails = null
    mail.folders.INBOX!.mail = []
    await expect(keepFind(db, vault, id, deps())).rejects.toThrow('no longer in the mailbox')
    expect(await finds()).toHaveLength(1)
  })

  it('keeps an email that has no ID of its own only while its number still means the same email', async () => {
    inbox({ subject: 'Your receipt', id: null })
    await check()
    const [{ id } = { id: '' }] = await finds()
    mail.folders.INBOX!.uidValidity = '2'
    await expect(keepFind(db, vault, id, deps())).rejects.toThrow('no longer in the mailbox')
    mail.folders.INBOX!.uidValidity = '1'
    expect((await keepFind(db, vault, id, deps())).documentIds).toHaveLength(1)
  })

  it('forgets a dismissed email, and can skip its sender until that is undone', async () => {
    inbox({ subject: 'Receipt A' }, { subject: 'Receipt B' }, { subject: 'Receipt C' }, { subject: 'Receipt D', from: 'Other <other@example.com>' })
    await check()
    const idOf = async (subject: string) => (await finds()).find(f => f.subject === subject)!.id
    expect(await dismissFind(db, KEY, await idOf('Receipt A'), false)).toBe(1)
    expect((await db.select().from(mailFinds)).filter(f => f.content === null)).toHaveLength(1)
    expect(await dismissFind(db, KEY, await idOf('Receipt B'), true)).toBe(2)
    expect((await finds()).map(f => f.subject)).toEqual(['Receipt D'])
    inbox({ subject: 'Receipt E', from: 'SHOP <Shop@Example.com>' })
    expect((await check())?.found).toBe(0)
    const [skipped] = (await listMailboxes(db))[0]!.skipped
    expect(skipped?.sender).toBe('shop@example.com')
    await unskipSender(db, skipped!.id)
    inbox({ subject: 'Receipt F' })
    expect((await check())?.found).toBe(1)
  })

  it('removes everything waiting with the mailbox, but not what was kept', async () => {
    inbox({ subject: 'Receipt A' }, { subject: 'Receipt B' })
    await check()
    await keepFind(db, vault, (await finds())[0]!.id, deps())
    await removeMailbox(db, box)
    expect(await finds()).toHaveLength(0)
    expect(await db.select().from(documents)).toHaveLength(1)
  })
})
