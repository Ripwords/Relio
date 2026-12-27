import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from '@napi-rs/canvas'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { claims, documentPay, documents, mailboxes, mailFinds, mailFolders, mailRelooks, mailYears, transfers } from '../db/schema'
import { ReadingFailed } from '../server/lib/ai-service'
import type { AskModel } from '../server/lib/ask-model'
import type { JudgeMail, Verdict } from '../server/lib/judge-mail'
import { fileNames, foldersToRead, MailFailed, receivedIn, searchDays, type MailReader, type MailSummary, type WithMail } from '../server/lib/mail'
import { htmlText, mailPdf, openMail } from '../server/lib/mail-content'
import { likelyTax } from '../server/lib/mail-rules'
import { pdfText } from '../server/lib/pdf-text'
import { openDocument, type Vault } from '../server/services/documents'
import { decryptText } from '../server/utils/encryption'
import { addFilePassword, listFilePasswords, rememberPassword, removeFilePassword, restoreFilePassword, type SavedPassword } from '../server/services/file-passwords'
import { todayInMalaysia } from '../server/services/common'
import {
  addMailbox, checkMailbox, dismissFinds, earlierMail, findFile, forgetFinds, keepFinds, keptToRead, listFinds, listMailboxes, lookThroughYear, mailboxesToCheck, MOST_PER_CHECK, openLocked,
  readKept, removeMailbox, restoreFinds, unlockFile, unskipSender, viewFind,
} from '../server/services/mailboxes'
import { addTaxpayer } from '../server/services/people'
import { yearView } from '../server/services/year'
import { usualHost, yearLine } from '../shared/mail'
import { emptyTables, RM, testDb } from './db'
import { lockedPdf } from './locked-pdf'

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

/** One line of text under another, as a bank's advice is laid out. */
function pdfOf(lines: string[]): Buffer {
  const doc = new PDFDocument()
  const page = doc.beginPage(595, 842)
  page.font = '12px Helvetica'
  lines.forEach((line, i) => page.fillText(line, 40, 60 + i * 20))
  doc.endPage()
  return doc.close()
}

interface Sent { from?: string, to?: string, subject: string, date?: string, id?: string | null, body?: string, file?: { name: string, bytes: Buffer }, second?: { name: string, bytes: Buffer } }
function eml({ from = 'Shop <shop@example.com>', to = 'me@example.org', subject, id = `<${subject}@example.com>`, body = 'Hello', file, second }: Sent): Buffer {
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
class FakeMail {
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
  }

  with: WithMail = async (_account, use) => {
    this.signIns++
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
    expect(guess('PENGESAHAN PENERIMAAN BAYARAN POTONGAN CUKAI BULANAN (PCB)')).toBe('tax')
    expect(guess('Monthly tax deduction (MTD) statement')).toBe('tax')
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

describe('the days of a year, in Malaysia', () => {
  const at = (iso: string) => new Date(iso)
  it('asks the mail server for a day more on each side, because its day may start at another hour', () => {
    expect(searchDays({ since: '2025-01-01', before: '2026-01-01' })).toEqual({ since: '2024-12-31', before: '2026-01-02' })
    expect(searchDays({ since: '2026-01-01' })).toEqual({ since: '2025-12-31' })
  })
  it('counts an email by the day it arrived in Malaysia', () => {
    const year = { since: '2025-01-01', before: '2026-01-01' }
    // Ten past midnight on 1 January in Malaysia is still 31 December for a server on world time.
    expect(receivedIn(at('2024-12-31T16:10:00Z'), year)).toBe(true)
    expect(receivedIn(at('2024-12-31T15:50:00Z'), year)).toBe(false)
    expect(receivedIn(at('2025-12-31T15:30:00Z'), year)).toBe(true)
    expect(receivedIn(at('2025-12-31T16:10:00Z'), year)).toBe(false)
    expect(receivedIn(at('2025-12-31T16:10:00Z'), { since: '2026-01-01' })).toBe(true)
    expect(receivedIn(at('2025-12-31T15:30:00Z'), { since: '2026-01-01' })).toBe(false)
  })
  it('does not drop an email whose arrival the server does not say', () => {
    expect(receivedIn(undefined, { since: '2025-01-01', before: '2026-01-01' })).toBe(true)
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
  const finds = async () => (await listFinds(db, KEY, me)).waiting
  const aside = async () => (await listFinds(db, KEY, me)).aside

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

  const deps = (reads = true) => ({ withMail: mail.with, reads, today: TODAY })
  const laptop: AskModel = async () => ({
    kind: 'receipt', vendor: 'Shop', date: '2026-03-04', total: '3200.00', currency: 'MYR', reliefCode: 'LIFESTYLE', premiums: [], pay: null,
  })
  const receipt = (subject: string, line = subject): Sent => ({ subject, file: { name: `${subject}.pdf`, bytes: pdf(`${line} Total RM 3,200.00`) } })
  const waiting = async () => (await finds()).map(f => f.id)
  const suggested = async () => (await yearView(db, me, 2026, TODAY)).claims

  it('keeps the attached file and reads it like an upload', async () => {
    inbox(receipt('Your receipt'))
    await check()
    const [id = ''] = await waiting()
    expect(await keepFinds(db, vault, [id], deps())).toEqual({ kept: [id], gone: 0, locked: 0, toRead: [id], elsewhere: [], years: [], received: [] })
    expect(await db.select().from(documents)).toMatchObject([{ personId: me, fileName: 'Your receipt.pdf', year: 2026 }])
    expect(await finds()).toEqual([])
    expect(await readKept(db, vault, id, laptop, TODAY)).toEqual({ claims: 1, unread: 0, elsewhere: [], years: [2026] })
    expect(await suggested()).toMatchObject([{ status: 'suggested' }])
    // Whoever reads it second, an open page or the hourly check, has nothing left to do.
    expect(await readKept(db, vault, id, laptop, TODAY)).toEqual({ claims: 0, unread: 0, elsewhere: [], years: [] })
    // Going over the mailbox again must not bring back what was already decided.
    await db.delete(mailFolders)
    expect((await check())?.found).toBe(0)
  })

  it('keeps a tax email as a tax payment, which no reading turns into a claim', async () => {
    inbox(receipt('CP500 notice'), receipt('Your receipt'))
    await checkMailbox(db, KEY, box, { withMail: mail.with, judge: judged({ what: 'tax', vendor: 'LHDN', totalSen: RM(3200), reliefCode: null }).judge, today: TODAY })
    const ids = await waiting()
    await keepFinds(db, vault, ids, deps())
    const kinds = async () => Object.fromEntries((await db.select().from(documents)).map(d => [d.fileName, d.kind]))
    expect(await kinds()).toEqual({ 'CP500 notice.pdf': 'tax', 'Your receipt.pdf': null })
    for (const id of ids) await readKept(db, vault, id, laptop, TODAY)
    expect(await kinds()).toEqual({ 'CP500 notice.pdf': 'tax', 'Your receipt.pdf': 'receipt' })
    expect(await suggested()).toHaveLength(1)
  })

  it('leaves a file the person already sorted as it is when a tax email brings it back from the bin', async () => {
    inbox(receipt('CP500 notice'))
    await checkMailbox(db, KEY, box, { withMail: mail.with, judge: judged({ what: 'tax', vendor: 'LHDN', totalSen: RM(3200), reliefCode: null }).judge, today: TODAY })
    const [id = ''] = await waiting()
    await keepFinds(db, vault, [id], deps(false))
    await db.update(documents).set({ kind: 'other' })
    await restoreFinds(db, KEY, [id])
    await keepFinds(db, vault, [id], deps(false))
    expect(await db.select().from(documents)).toMatchObject([{ kind: 'other', binnedAt: null }])
  })

  it('keeps many at once with one sign-in, and carries on past one that is gone', async () => {
    inbox(receipt('Receipt A'), receipt('Receipt B'), receipt('Receipt C'))
    await check()
    const ids = await waiting()
    const gone = (await finds()).find(f => f.subject === 'Receipt B')!.id
    mail.folders.INBOX!.mail[1]!.id = '<moved@example.com>'
    mail.signIns = 0
    const result = await keepFinds(db, vault, ids, deps())
    expect(result).toMatchObject({ gone: 1 })
    expect(result.kept).toHaveLength(2)
    expect(mail.signIns).toBe(1)
    expect(await waiting()).toEqual([gone])
  })

  it('leaves kept files for the hourly check when the page was closed before they were read', async () => {
    inbox(receipt('Your receipt'))
    await check()
    const ids = await waiting()
    await keepFinds(db, vault, ids, deps())
    expect(await keptToRead(db, new Date())).toEqual([])
    expect(await keptToRead(db, new Date(Date.now() + 3_600_000))).toEqual(ids)
    await readKept(db, vault, ids[0]!, laptop, TODAY)
    expect(await keptToRead(db, new Date(Date.now() + 3_600_000))).toEqual([])
  })

  it('files a payslip that came in January under the year it is for', async () => {
    const late = { ...receipt('Payslip', 'Payslip 31 Dec 2025'), date: '2026-01-15' }
    inbox(late)
    await check()
    expect(await keepFinds(db, vault, await waiting(), deps(false))).toMatchObject({ elsewhere: [2025], years: [2025] })
    expect(await db.select().from(documents)).toMatchObject([{ year: 2025, documentDate: '2025-12-31' }])
  })

  it('keeps the figures on a payslip that came by email', async () => {
    inbox({ ...receipt('Payslip', 'Payslip 31 Dec 2025'), date: '2026-01-15' })
    await check()
    const [id = ''] = await waiting()
    await keepFinds(db, vault, [id], deps())
    const hr: AskModel = async () => ({
      kind: 'income', vendor: 'Contoso Sdn Bhd', date: '2025-12-31', total: '5870.85', currency: 'MYR', reliefCode: null, premiums: [],
      pay: { employer: 'Contoso Sdn Bhd', employerTaxNo: null, employerEpfNo: null, form: 'payslip', period: '2025-12', year: '2025', gross: '7000.00', basic: null, pcb: '317.50', epf: '770.00', socso: '41.65' },
    })
    await readKept(db, vault, id, hr, TODAY)
    const [document] = await db.select().from(documents)
    expect(await db.select().from(documentPay)).toEqual([{ documentId: document?.id, form: 'payslip', period: '2025-12', year: 2025, employer: 'Contoso Sdn Bhd', grossSen: RM(7000), pcbSen: RM(317.5), epfSen: RM(770), socsoSen: RM(41.65), basicSen: null, employerTaxNo: null, employerEpfNo: null, detailsRead: true, readAt: expect.any(Date) }])
  })

  it('says so when reading moves a file to another year', async () => {
    inbox(receipt('Your receipt'))
    await check()
    const [id = ''] = await waiting()
    expect(await keepFinds(db, vault, [id], deps())).toMatchObject({ elsewhere: [], years: [] })
    expect(await readKept(db, vault, id, async q => ({ ...await laptop(q), date: '2025-03-04' }), TODAY)).toEqual({ claims: 1, unread: 0, elsewhere: [2025], years: [2025] })
  })

  it('has nothing to read without an AI service', async () => {
    inbox(receipt('Your receipt'))
    await check()
    expect(await keepFinds(db, vault, await waiting(), deps(false))).toMatchObject({ toRead: [] })
  })

  it('keeps the email itself when it has no file, even after it moved folder', async () => {
    inbox({ subject: 'Your receipt', body: 'Laptop\nTotal RM 3,200.00' })
    await check()
    mail.folders.Archive = { uidValidity: '5', mail: mail.folders.INBOX!.mail.splice(0) }
    await keepFinds(db, vault, await waiting(), deps())
    expect(await db.select().from(documents)).toMatchObject([{ fileName: 'Your receipt.pdf', mime: 'application/pdf', totalSen: RM(3200) }])
  })

  it('keeps the file when the AI service fails, and says so', async () => {
    inbox(receipt('Your receipt'))
    await check()
    const [id = ''] = await waiting()
    await keepFinds(db, vault, [id], deps())
    expect(await readKept(db, vault, id, async () => { throw new ReadingFailed('busy') }, TODAY)).toEqual({ claims: 0, unread: 1, elsewhere: [], years: [2026] })
    expect(await db.select().from(documents)).toHaveLength(1)
  })

  it('leaves the email waiting when it is gone or the server is down', async () => {
    inbox({ subject: 'Your receipt' })
    await check()
    const ids = await waiting()
    mail.fails = 'unreachable'
    await expect(keepFinds(db, vault, ids, deps())).rejects.toThrow('could not be reached')
    await expect(viewFind(db, KEY, ids[0]!, mail.with)).rejects.toThrow('could not be reached')
    mail.fails = null
    mail.folders.INBOX!.mail = []
    expect(await keepFinds(db, vault, ids, deps())).toEqual({ kept: [], gone: 1, locked: 0, toRead: [], elsewhere: [], years: [], received: [] })
    await expect(viewFind(db, KEY, ids[0]!, mail.with)).rejects.toThrow('no longer in the mailbox')
    expect(await waiting()).toEqual(ids)
  })

  it('keeps an email that has no ID of its own only while its number still means the same email', async () => {
    inbox({ subject: 'Your receipt', id: null })
    await check()
    const ids = await waiting()
    mail.folders.INBOX!.uidValidity = '2'
    expect(await keepFinds(db, vault, ids, deps())).toMatchObject({ gone: 1 })
    mail.folders.INBOX!.uidValidity = '1'
    expect(await keepFinds(db, vault, ids, deps())).toMatchObject({ kept: ids })
  })

  it('shows the email and its files before anything is decided', async () => {
    const file = { name: 'receipt.pdf', bytes: pdf('Laptop') }
    inbox({ subject: 'Your receipt', body: 'Thanks for buying a laptop', file })
    await check()
    const [id = ''] = await waiting()
    expect(await viewFind(db, KEY, id, mail.with)).toEqual({ text: 'Thanks for buying a laptop', files: [{ name: 'receipt.pdf', locked: false }] })
    expect(await findFile(db, KEY, id, 0, mail.with)).toEqual({ name: 'receipt.pdf', mime: 'application/pdf', bytes: file.bytes })
    await expect(findFile(db, KEY, id, 1, mail.with)).rejects.toThrow('no longer exists')
    expect(await waiting()).toEqual([id])
    expect(await db.select().from(documents)).toEqual([])
  })

  it('says who sent it by name', async () => {
    inbox({ subject: 'Receipt A', from: '"Kedai Buku" <hello@example.com>' }, { subject: 'Receipt B', from: 'plain@example.com' })
    await check()
    expect((await finds()).map(f => [f.sender, f.senderName]).sort()).toEqual([['hello@example.com', 'Kedai Buku'], ['plain@example.com', null]])
  })

  it('sets emails aside, shows them there, and brings them back', async () => {
    inbox({ subject: 'Receipt A' }, { subject: 'Receipt B' }, { subject: 'Receipt C' })
    await check()
    const ids = await waiting()
    expect((await dismissFinds(db, KEY, ids.slice(0, 2), false)).sort()).toEqual(ids.slice(0, 2).sort())
    expect(await waiting()).toEqual(ids.slice(2))
    expect(await aside()).toHaveLength(2)
    await restoreFinds(db, KEY, ids.slice(0, 2))
    expect(await waiting()).toEqual(ids)
    expect(await aside()).toEqual([])
  })

  it('forgets what an email said a month after it was dealt with', async () => {
    inbox({ subject: 'Receipt A' }, { subject: 'Receipt B' })
    await check()
    const [first = '', second = ''] = await waiting()
    await dismissFinds(db, KEY, [first], false)
    expect(await forgetFinds(db, new Date())).toBe(0)
    expect(await forgetFinds(db, new Date(Date.now() + 31 * 86_400_000))).toBe(1)
    expect(await aside()).toEqual([])
    await restoreFinds(db, KEY, [first])
    expect(await waiting()).toEqual([second])
    // What was decided is still remembered.
    await db.delete(mailFolders)
    expect((await check())?.found).toBe(0)
  })

  it('takes back what was kept, with the suggestions it made, and can keep it again', async () => {
    inbox(receipt('Your receipt'))
    await check()
    const [id = ''] = await waiting()
    await keepFinds(db, vault, [id], deps())
    await readKept(db, vault, id, laptop, TODAY)
    await restoreFinds(db, KEY, [id])
    expect(await waiting()).toEqual([id])
    expect((await db.select().from(documents))[0]?.binnedAt).not.toBeNull()
    expect(await db.select().from(claims)).toEqual([])
    expect(await keepFinds(db, vault, [id], deps())).toMatchObject({ toRead: [id] })
    expect(await readKept(db, vault, id, laptop, TODAY)).toEqual({ claims: 1, unread: 0, elsewhere: [], years: [2026] })
    expect((await db.select().from(documents))[0]?.binnedAt).toBeNull()
  })

  it('taking an email back leaves a file that was already in Records alone', async () => {
    const file = { name: 'receipt.pdf', bytes: pdf('Laptop') }
    inbox({ subject: 'Receipt A', file }, { subject: 'Receipt B', file })
    await check()
    const [first = '', second = ''] = await waiting()
    await keepFinds(db, vault, [first], deps(false))
    expect(await keepFinds(db, vault, [second], deps())).toMatchObject({ kept: [second], toRead: [] })
    await restoreFinds(db, KEY, [second])
    expect(await db.select().from(documents)).toMatchObject([{ binnedAt: null }])
  })

  it('keeps the first decision when the same button is pressed twice', async () => {
    inbox(receipt('Your receipt'))
    await check()
    const ids = await waiting()
    await keepFinds(db, vault, ids, deps(false))
    expect(await keepFinds(db, vault, ids, deps(false))).toEqual({ kept: [], gone: 0, locked: 0, toRead: [], elsewhere: [], years: [], received: [] })
    expect(await dismissFinds(db, KEY, ids, false)).toEqual([])
    await restoreFinds(db, KEY, ids)
    expect((await db.select().from(documents))[0]?.binnedAt).not.toBeNull()
  })

  it('can skip a sender until that is undone', async () => {
    inbox({ subject: 'Receipt A' }, { subject: 'Receipt B' }, { subject: 'Receipt D', from: 'Other <other@example.com>' })
    await check()
    const [{ id } = { id: '' }] = (await finds()).filter(f => f.subject === 'Receipt B')
    const hidden = await dismissFinds(db, KEY, [id], true)
    expect(hidden).toHaveLength(2)
    expect((await finds()).map(f => f.subject)).toEqual(['Receipt D'])
    inbox({ subject: 'Receipt E', from: 'SHOP <Shop@Example.com>' })
    expect((await check())?.found).toBe(0)
    const [skipped] = (await listMailboxes(db))[0]!.skipped
    expect(skipped?.sender).toBe('shop@example.com')
    await unskipSender(db, skipped!.id)
    inbox({ subject: 'Receipt F' })
    expect((await check())?.found).toBe(1)
    await dismissFinds(db, KEY, [(await finds()).find(f => f.subject === 'Receipt F')!.id], true)
    await restoreFinds(db, KEY, hidden)
    expect((await listMailboxes(db))[0]!.skipped).toEqual([])
  })

  describe('with locked files', () => {
    const slip = (month: string, password = '900101'): Sent => ({
      subject: `Payslip ${month}`, from: 'HR <hr@example.com>', file: { name: `${month}.pdf`, bytes: lockedPdf([`Payslip ${month}`, 'Gross pay RM 5,000.00'], password) },
    })
    const pay: Verdict = { what: 'pay', vendor: 'Employer', totalSen: null, reliefCode: null }

    it('opens the one file a password was typed for, and never keeps it readable', async () => {
      inbox(slip('January'), slip('February', 'another'))
      await check(judged(pay, pay).judge)
      const january = (await finds()).find(f => f.subject === 'Payslip January')!.id
      await expect(unlockFile(db, KEY, january, 0, 'another', mail.with)).rejects.toThrow('does not open this file')
      expect((await db.execute('select * from file_passwords')).rows).toEqual([])
      await unlockFile(db, KEY, january, 0, '900101', mail.with)
      expect((await finds()).filter(f => f.locked).map(f => f.subject)).toEqual(['Payslip February'])
      expect((await viewFind(db, KEY, january, mail.with)).files).toEqual([{ name: 'January.pdf', locked: false }])
      expect(JSON.stringify((await db.execute('select * from file_passwords')).rows)).not.toContain('900101')
    })

    it('keeps an email locked until each of its files is open', async () => {
      inbox({ ...slip('January'), second: { name: 'other.pdf', bytes: lockedPdf(['Bonus'], 'another') } })
      await check(judged(pay).judge)
      const id = (await finds())[0]!.id
      await unlockFile(db, KEY, id, 0, '900101', mail.with)
      expect((await viewFind(db, KEY, id, mail.with)).files.map(f => f.locked)).toEqual([false, true])
      expect((await finds())[0]!.locked).toBe(true)
      await unlockFile(db, KEY, id, 1, 'another', mail.with)
      expect((await finds())[0]!.locked).toBe(false)
    })

    it('then opens others with the same password, and leaves the rest alone', async () => {
      inbox(slip('January'), slip('February'), slip('March', 'another'))
      await check(judged(pay, pay, pay).judge)
      await unlockFile(db, KEY, (await finds()).find(f => f.subject === 'Payslip January')!.id, 0, '900101', mail.with)
      expect(await openLocked(db, KEY, me, mail.with)).toBe(1)
      expect((await finds()).filter(f => f.locked).map(f => f.subject)).toEqual(['Payslip March'])
      expect(await openLocked(db, KEY, me, mail.with)).toBe(0)
    })

    it('can unlock one that was set aside', async () => {
      inbox(slip('January'))
      await check(judged(pay).judge)
      const ids = await waiting()
      await dismissFinds(db, KEY, ids, false)
      await unlockFile(db, KEY, ids[0]!, 0, '900101', mail.with)
      expect((await listFinds(db, KEY, me)).aside[0]?.locked).toBe(false)
    })

    it('opens the next one by itself, so what it says can be sorted and read', async () => {
      await rememberPassword(db, KEY, me, '900101')
      inbox(slip('April'))
      let seen = ''
      await check(async ({ mail: m }) => { seen = m.files[0]?.text ?? ''; return pay })
      expect(seen).toContain('Gross pay')
      expect((await finds())[0]?.locked).toBe(false)
      const ids = await waiting()
      expect(await keepFinds(db, vault, ids, deps())).toMatchObject({ toRead: ids })
      let password: string | undefined
      await readKept(db, vault, ids[0]!, async (question) => { password = question.password; return { ...await laptop(question), kind: 'income', reliefCode: null } }, TODAY)
      expect(password).toBe('900101')
    })

    it('notes when a saved password opened an email, and which kept documents it opens', async () => {
      await addFilePassword(db, KEY, me, '900101')
      expect(await listFilePasswords(db)).toMatchObject([{ opens: 0, lastUsedOn: null }])
      inbox(slip('April'), slip('May'))
      await check(judged(pay, pay).judge)
      expect(await listFilePasswords(db)).toMatchObject([{ opens: 0, lastUsedOn: todayInMalaysia() }])
      await keepFinds(db, vault, await waiting(), deps())
      expect(await listFilePasswords(db)).toMatchObject([{ opens: 2, lastUsedOn: todayInMalaysia() }])
    })

    it('no longer tries a password that was removed, until it is put back', async () => {
      await addFilePassword(db, KEY, me, '900101')
      const [{ id }] = await listFilePasswords(db) as [SavedPassword]
      await removeFilePassword(db, me, id)
      inbox(slip('April'))
      await check(judged(pay).judge)
      expect((await finds())[0]?.locked).toBe(true)
      expect(await openLocked(db, KEY, me, mail.with)).toBe(0)
      await restoreFilePassword(db, me, id)
      expect(await openLocked(db, KEY, me, mail.with)).toBe(1)
      expect((await finds())[0]?.locked).toBe(false)
    })

    it('can be kept without the password, and is then not sent anywhere', async () => {
      inbox(slip('May'))
      await check(judged(pay).judge)
      const ids = await waiting()
      expect(await keepFinds(db, vault, ids, deps())).toEqual({ kept: ids, gone: 0, locked: 1, toRead: [], elsewhere: [], years: [2026], received: [] })
    })
  })

  describe('looking through another year', () => {
    const old = (subject: string, date: string): Sent => ({ subject, date })
    const many = (n: number, date = '2025-03-04'): Sent[] => Array.from({ length: n }, (_, i) => old(`Receipt ${i}`, date))
    const subjects = async () => (await finds()).map(f => f.subject).sort()
    const years = () => db.select().from(mailYears)

    it('offers every year with rules that some mailbox has not been through, and nothing without a mailbox', async () => {
      expect((await earlierMail(db, TODAY)).choices).toEqual([2025, 2024, 2023])
      await lookThroughYear(db, 2024, TODAY)
      expect((await earlierMail(db, TODAY)).choices).toEqual([2025, 2023])
      await removeMailbox(db, box)
      expect(await earlierMail(db, TODAY)).toEqual({ choices: [], running: [], looked: [], stuck: [], again: [] })
    })

    it('refuses a year without rules, a year to come, and says nothing new for a year already followed', async () => {
      await expect(lookThroughYear(db, 2019, TODAY)).rejects.toThrow()
      await expect(lookThroughYear(db, 2027, TODAY)).rejects.toThrow()
      expect(await lookThroughYear(db, 2026, TODAY)).toEqual([])
      expect(await years()).toEqual([])
    })

    it('goes through that year only, not the years around it', async () => {
      inbox(old('Receipt 2024', '2024-12-31'), old('Receipt first day', '2025-01-01'), old('Lunch in 2025?', '2025-05-05'), old('Receipt last day', '2025-12-31'), { subject: 'Receipt now' })
      await check()
      expect(await subjects()).toEqual(['Receipt now'])
      expect(await lookThroughYear(db, 2025, TODAY)).toEqual([box])
      expect((await earlierMail(db, TODAY)).running).toEqual([{ year: 2025, done: 0, of: 1, reachedOn: null }])
      expect(await check()).toEqual({ found: 2, problem: null })
      expect(await subjects()).toEqual(['Receipt first day', 'Receipt last day', 'Receipt now'])
      expect(mail.opened).not.toContain('Receipt 2024')
      expect((await finds()).find(f => f.subject === 'Receipt last day')?.sentOn).toBe('2025-12-31')
      expect(await earlierMail(db, TODAY)).toEqual({ choices: [2024, 2023], running: [], looked: [2025], stuck: [], again: [] })
      // Nothing is listed again once a year is done.
      const listed = mail.listed.length
      expect(await check()).toEqual({ found: 0, problem: null })
      expect(mail.listed).toHaveLength(listed)
      // Mail that arrives afterwards is still followed from where it was.
      inbox({ subject: 'Receipt later' })
      expect((await check())?.found).toBe(1)
    })

    it('does nothing new when pressed twice', async () => {
      inbox(old('Receipt A', '2025-02-02'))
      await lookThroughYear(db, 2025, TODAY)
      await check()
      expect(await lookThroughYear(db, 2025, TODAY)).toEqual([])
      expect(await years()).toHaveLength(1)
      expect(await check()).toEqual({ found: 0, problem: null })
      expect(mail.opened).toEqual(['Receipt A'])
      expect((await earlierMail(db, TODAY)).looked).toEqual([2025])
    })

    it('goes on after a stop without leaving out or repeating an email', async () => {
      inbox(...many(6))
      await lookThroughYear(db, 2025, TODAY)
      let calls = 0
      expect(await check(async () => { if (++calls === 3) throw new ReadingFailed('busy'); return yes })).toEqual({ found: 2, problem: 'ai' })
      expect((await earlierMail(db, TODAY)).running).toEqual([{ year: 2025, done: 0, of: 1, reachedOn: '2025-03-04' }])
      // A check that died right after an email was listed, before the mark was written, reads that one again and finds it once.
      const [row] = await years()
      await db.update(mailYears).set({ folders: { INBOX: { ...row!.folders.INBOX!, lastUid: 1 } } })
      expect(await check()).toEqual({ found: 4, problem: null })
      expect(await finds()).toHaveLength(6)
      expect(mail.opened.filter(s => s !== 'Receipt 1' && s !== 'Receipt 2')).toEqual(['Receipt 0', 'Receipt 3', 'Receipt 4', 'Receipt 5'])
      expect((await earlierMail(db, TODAY)).looked).toEqual([2025])
    })

    it('does a limited amount at a time, and new mail is read first while it runs', async () => {
      inbox(...many(MOST_PER_CHECK + 5))
      await check()
      await lookThroughYear(db, 2025, TODAY)
      expect((await check())?.found).toBe(MOST_PER_CHECK)
      expect((await earlierMail(db, TODAY)).running).toMatchObject([{ year: 2025, done: 0, of: 1 }])
      inbox({ subject: 'Receipt new' })
      mail.opened = []
      expect((await check())?.found).toBe(6)
      expect(mail.opened[0]).toBe('Receipt new')
      expect(mail.opened).toHaveLength(6)
      expect(new Set(mail.listed).size).toBe(MOST_PER_CHECK + 5)
      expect((await earlierMail(db, TODAY)).looked).toEqual([2025])
    }, 30_000)

    it('never lists an email twice: one already found, or a copy in another folder', async () => {
      inbox(old('Receipt A', '2025-02-02'), old('Receipt B', '2025-02-03'))
      mail.folders.Receipts = { uidValidity: '9', mail: [old('Receipt A', '2025-02-02')] }
      await lookThroughYear(db, 2025, TODAY)
      expect((await check())?.found).toBe(2)
      expect(mail.opened).toEqual(['Receipt A', 'Receipt B'])
      // Even going over the whole year again brings nothing back.
      await db.update(mailYears).set({ folders: {}, doneAt: null })
      expect((await check())?.found).toBe(0)
      expect(await finds()).toHaveLength(2)
    })

    it('starts a folder again when the mail server renumbers it, and still finishes', async () => {
      inbox(...many(4))
      await lookThroughYear(db, 2025, TODAY)
      let calls = 0
      await check(async () => { if (++calls === 3) throw new ReadingFailed('busy'); return yes })
      mail.folders.INBOX!.uidValidity = '2'
      expect(await check()).toEqual({ found: 2, problem: null })
      expect(await finds()).toHaveLength(4)
      expect((await earlierMail(db, TODAY)).looked).toEqual([2025])
      expect((await check())?.found).toBe(0)
    })

    describe('with several mailboxes', () => {
      let other: FakeMail
      let second: string
      const route: WithMail = (account, use) => (account.address === 'other@example.org' ? other : mail).with(account, use)
      const checkBox = (id: string) => checkMailbox(db, KEY, id, { withMail: route, judge: judged().judge, today: TODAY })
      const connect = (address: string, today = TODAY) => addMailbox(db, KEY, { personId: me, address, host: 'mail.example.org', password: 'secret-pass' }, route, today)
      beforeEach(async () => {
        other = new FakeMail()
        second = await connect('other@example.org')
      })

      it('starts every mailbox with one press, and one that cannot sign in does not hold up the rest', async () => {
        inbox(old('Receipt mine', '2025-02-02'))
        other.folders.INBOX!.mail.push(old('Receipt theirs', '2025-04-04'))
        expect((await lookThroughYear(db, 2025, TODAY)).sort()).toEqual([box, second].sort())
        other.fails = 'signIn'
        expect((await checkBox(second))?.problem).toBe('signIn')
        expect((await checkBox(box))?.found).toBe(1)
        expect(await earlierMail(db, TODAY)).toEqual({
          choices: [2024, 2023], running: [{ year: 2025, done: 1, of: 2, reachedOn: null }], looked: [],
          stuck: [{ id: second, address: 'other@example.org', problem: 'signIn' }], again: [],
        })
        other.fails = null
        await connect('other@example.org')
        expect((await checkBox(second))?.found).toBe(1)
        expect(await subjects()).toEqual(['Receipt mine', 'Receipt theirs'])
        expect(await earlierMail(db, TODAY)).toEqual({ choices: [2024, 2023], running: [], looked: [2025], stuck: [], again: [] })
      })

      it('offers a year again for a mailbox connected later, and then starts only that one', async () => {
        await lookThroughYear(db, 2025, TODAY)
        await checkBox(box)
        await checkBox(second)
        expect((await earlierMail(db, TODAY)).looked).toEqual([2025])
        other = new FakeMail()
        await removeMailbox(db, second)
        const late = await connect('other@example.org')
        expect(await earlierMail(db, TODAY)).toMatchObject({ choices: [2025, 2024, 2023], running: [], looked: [] })
        expect(await lookThroughYear(db, 2025, TODAY)).toEqual([late])
        expect((await earlierMail(db, TODAY)).running).toEqual([{ year: 2025, done: 1, of: 2, reachedOn: null }])
      })

      it('offers this year only when a mailbox does not follow all of it', async () => {
        expect((await earlierMail(db, '2027-02-01')).choices).toEqual([2025, 2024, 2023])
        other = new FakeMail()
        await removeMailbox(db, second)
        const late = await connect('other@example.org', '2027-02-01')
        expect((await earlierMail(db, '2027-02-01')).choices).toEqual([2026, 2025, 2024, 2023])
        expect(await lookThroughYear(db, 2026, '2027-02-01')).toEqual([late])
      })
    })

    it('says in a few words how far a year is', () => {
      expect(yearLine({ year: 2025, done: 0, of: 1, reachedOn: null })).toBe('2025: started')
      expect(yearLine({ year: 2025, done: 0, of: 1, reachedOn: '2025-03-09' })).toBe('2025: reached March')
      expect(yearLine({ year: 2025, done: 0, of: 1, reachedOn: '2024-12-30' })).toBe('2025: started')
      expect(yearLine({ year: 2025, done: 1, of: 3, reachedOn: null })).toBe('2025: 1 of 3 mailboxes done')
      expect(yearLine({ year: 2025, done: 2, of: 3, reachedOn: '2025-03-09' })).toBe('2025: 2 of 3 mailboxes done, the other reached March')
      expect(yearLine({ year: 2025, done: 2, of: 3, reachedOn: '2024-12-30' })).toBe('2025: 2 of 3 mailboxes done')
    })
  })

  describe('money received by bank transfer', () => {
    const ADVICE = ['CREDIT ADVICE', 'Originator Name : CONTOSO SDN BHD', 'Reference No : INV-2026-011', 'Amount : MYR 464.00', 'Value Date : 26/11/2026', 'Beneficiary Account No : 1234567890123']
    const BODY = 'A transaction amounting to MYR 464.00 for DFT Credit Advice, performed via Example Bank Corporate Banking has been successfully credited to your Account No. 1234567890123 on 26/11/2026 17:13:53.'
    const bank = 'Example Bank <no-reply@e-services.bank.example>'
    const advice = (subject = 'DFT IBG CREDIT ADVICE', lines = ADVICE): Sent => ({ from: bank, subject, date: '2026-11-26', body: BODY, file: { name: 'Advice.pdf', bytes: pdfOf(lines) } })
    /** Marks the folder as read to the end, the way a check with the old rules left it. */
    const alreadyPassed = () => db.insert(mailFolders).values({ mailboxId: box, path: 'INBOX', uidValidity: '1', lastUid: mail.folders.INBOX!.mail.length })
    const relook = (year = 2026) => db.insert(mailRelooks).values({ mailboxId: box, year })

    it('is picked out and read on this server, without asking an AI service, and never keeps the whole account number', async () => {
      inbox(advice(), { from: bank, subject: 'IBG Debit Advice', body: 'MYR 50.00 has been debited' }, { from: bank, subject: 'Your OTP is 123456' })
      const { asked, judge } = judged()
      expect(await check(judge)).toEqual({ found: 1, problem: null })
      expect(asked).toEqual([])
      expect(mail.opened).toEqual(['DFT IBG CREDIT ADVICE'])
      expect(await finds()).toMatchObject([{ what: 'credit', payer: 'CONTOSO SDN BHD', payerKey: 'contoso', totalSen: RM(464), creditedOn: '2026-11-26', relief: null }])
      const [row] = await db.select().from(mailFinds)
      expect(decryptText(row!.content!, KEY)).not.toContain('1234567890123')
      expect(decryptText(row!.content!, KEY)).toContain('"accountLast4":"0123"')
      const shown = await viewFind(db, KEY, row!.id, mail.with)
      expect(shown.text).toContain('•••• 0123')
      expect(shown.text).not.toContain('1234567890123')
    })

    it('becomes a record of money received when kept, and nothing is counted or sent to be read', async () => {
      inbox(advice())
      await check()
      const [id = ''] = await waiting()
      const kept = await keepFinds(db, vault, [id], deps())
      const [doc] = await db.select().from(documents)
      expect(kept).toMatchObject({ kept: [id], toRead: [], received: [doc?.id] })
      expect(doc).toMatchObject({ kind: 'transfer', vendor: 'CONTOSO SDN BHD', totalSen: RM(464), documentDate: '2026-11-26', year: 2026 })
      expect(decryptText(doc!.readText!, KEY)).not.toContain('1234567890123')
      expect(await db.select().from(transfers)).toMatchObject([{ documentId: doc?.id, reference: 'INV-2026-011', accountLast4: '0123', what: null, sourceId: null }])
      expect((await yearView(db, me, 2026, TODAY)).sources).toEqual([])
      // Putting the email back takes the record with it.
      await restoreFinds(db, KEY, [id])
      expect((await db.select().from(documents))[0]?.binnedAt).not.toBeNull()
    })

    it('keeps an email with no file as its own words, read the same way, with the account cut to four digits', async () => {
      inbox({ from: bank, subject: 'DFT IBG CREDIT ADVICE', date: '2026-11-26', body: BODY })
      await check(null)
      expect(await finds()).toMatchObject([{ what: 'credit', payer: null, payerKey: null, totalSen: RM(464) }])
      await keepFinds(db, vault, await waiting(), deps(false))
      const [doc] = await db.select().from(documents)
      expect(doc).toMatchObject({ kind: 'transfer', vendor: null, totalSen: RM(464), documentDate: '2026-11-26' })
      expect(decryptText(doc!.readText!, KEY)).not.toContain('1234567890123')
      const { bytes } = await openDocument(db, vault, doc!.id)
      expect(await pdfText(bytes)).not.toContain('1234567890123')
      expect(await pdfText(bytes)).toContain('0123')
    })

    it('shows up once after an upgrade, in mail that was already gone through, without opening anything twice', async () => {
      inbox({ subject: 'Receipt A' }, advice(), { subject: 'Receipt for a sofa' }, advice('Payment Advice from Contoso'), { subject: 'Lunch?' })
      // What the old rules made of it: one receipt found, one judged to be nothing, and the bank's notices never opened.
      await db.insert(mailFolders).values({ mailboxId: box, path: 'INBOX', uidValidity: '1', lastUid: 0 })
      mail.folders.INBOX!.mail.splice(1, 1)
      mail.folders.INBOX!.mail.splice(2, 1)
      await check(judged(yes, { what: null, vendor: null, totalSen: null, reliefCode: null }).judge)
      expect((await finds()).map(f => f.subject)).toEqual(['Receipt A'])
      mail.folders.INBOX!.mail.splice(1, 0, advice())
      mail.folders.INBOX!.mail.splice(3, 0, advice('Payment Advice from Contoso'))
      mail.folders.INBOX!.uidValidity = '1'
      await db.update(mailFolders).set({ lastUid: 5 })
      mail.opened = []
      expect(await check()).toEqual({ found: 0, problem: null })

      await relook()
      expect((await earlierMail(db, TODAY)).again).toEqual([2026])
      const { asked, judge } = judged()
      expect(await check(judge)).toEqual({ found: 2, problem: null })
      // Only the notices were opened: not the receipt that is waiting, and not the one judged to be nothing.
      expect(mail.opened).toEqual(['DFT IBG CREDIT ADVICE', 'Payment Advice from Contoso'])
      expect(asked).toEqual([])
      expect((await finds()).map(f => f.what).sort()).toEqual(['credit', 'credit', 'receipt'])
      expect((await earlierMail(db, TODAY)).again).toEqual([])
      // Done once: nothing is listed, opened or found again.
      const listed = mail.listed.length
      mail.opened = []
      expect(await check()).toEqual({ found: 0, problem: null })
      expect(mail.listed).toHaveLength(listed)
      expect(mail.opened).toEqual([])
      expect(await finds()).toHaveLength(3)
    })

    it('does not ask again about a notice that was already decided', async () => {
      inbox(advice('Credit Advice one'), advice('Credit Advice two'), advice('Credit Advice three'))
      await check()
      const idOf = async (subject: string) => (await finds()).find(f => f.subject === subject)?.id ?? ''
      const [one, two] = [await idOf('Credit Advice one'), await idOf('Credit Advice two')]
      await keepFinds(db, vault, [one], deps())
      await dismissFinds(db, KEY, [two], false)
      mail.opened = []
      await relook()
      expect(await check()).toEqual({ found: 0, problem: null })
      expect(mail.opened).toEqual([])
      expect((await finds()).map(f => f.subject)).toEqual(['Credit Advice three'])
      expect((await aside()).map(f => f.subject)).toEqual(['Credit Advice two'])
      expect((await db.select().from(mailRelooks))[0]?.doneAt).not.toBeNull()
    })

    it('looks again through an earlier year that was gone through, and through no year that was not', async () => {
      inbox({ ...advice('Credit Advice 2025'), date: '2025-06-01' }, { ...advice('Credit Advice 2024'), date: '2024-06-01' })
      await alreadyPassed()
      await relook(2025)
      await db.insert(mailYears).values({ mailboxId: box, year: 2025, doneAt: new Date() })
      expect(await check()).toEqual({ found: 1, problem: null })
      expect((await finds()).map(f => f.subject)).toEqual(['Credit Advice 2025'])
      expect(mail.opened).toEqual(['Credit Advice 2025'])
    })
  })

  it('removes everything waiting with the mailbox, but not what was kept', async () => {
    inbox({ subject: 'Receipt A' }, { subject: 'Receipt B' })
    await check()
    await keepFinds(db, vault, (await waiting()).slice(0, 1), deps())
    await removeMailbox(db, box)
    expect(await finds()).toHaveLength(0)
    expect(await db.select().from(documents)).toHaveLength(1)
  })
})
