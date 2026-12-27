import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from '@napi-rs/canvas'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { documentPay, documents, incomeSources, mailboxes, mailFinds } from '../db/schema'
import type { JudgeMail } from '../server/lib/judge-mail'
import { foldersToSearch, MailFailed, toSearch, type MailReader, type MailSummary, type WithMail } from '../server/lib/mail'
import type { MailQuery } from '../server/lib/mail-search'
import type { Vault } from '../server/services/documents'
import { keepFound, lookForMail, lookForPayslips, type Hit } from '../server/services/mail-search'
import { addMailbox, checkMailbox, dismissFinds, keepFinds, listFinds, listMailboxes, pickSender, unpickSender } from '../server/services/mailboxes'
import { addTaxpayer } from '../server/services/people'
import { payslipMonths } from '../server/services/payslips'
import { emptyTables, testDb } from './db'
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

interface Sent { from?: string, subject: string, date: string, body?: string, file?: { name: string, bytes: Buffer } }
const idOf = (sent: Sent): string => `<${sent.subject.replace(/\s+/g, '-')}@kedai-contoh.example>`
function eml(sent: Sent): Buffer {
  const head = [`From: ${sent.from ?? PAYROLL}`, 'To: aida@contoh.example', `Subject: ${sent.subject}`, `Message-ID: ${idOf(sent)}`, 'MIME-Version: 1.0']
  const text = ['Content-Type: text/plain; charset=utf-8', '', sent.body ?? 'Attached.']
  if (!sent.file) return Buffer.from([...head, ...text].join('\r\n'))
  return Buffer.from([
    ...head, 'Content-Type: multipart/mixed; boundary=XX', '', '--XX', ...text, '--XX',
    `Content-Type: application/pdf; name="${sent.file.name}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${sent.file.name}"`, '',
    sent.file.bytes.toString('base64').replace(/.{76}/g, '$&\r\n'), '--XX--', '',
  ].join('\r\n'))
}

const PAYROLL = 'Kedai Contoh HR <hr@kedai-contoh.example>'

/** A mailbox in memory that answers a search the way a mail server does, and counts what it was asked. */
class FakeMail {
  folders: Record<string, Sent[]> = { 'INBOX': [], 'Archive': [], 'Trash': [] }
  /** The folders a check goes through: the bin is left out, as on a real server. */
  read = ['INBOX', 'Archive']
  gmail = false
  /** Gmail's number for the conversation each email is in, by subject. */
  threads: Record<string, string> = {}
  asked: MailQuery[] = []
  fails: 'signIn' | null = null
  private summary = (sent: Sent, i: number): MailSummary => ({
    uid: i + 1, messageId: idOf(sent), from: sent.from ?? PAYROLL, to: ['aida@contoh.example'], subject: sent.subject, sentOn: sent.date, attachments: sent.file ? [sent.file.name] : [],
  })

  private fits = (m: MailSummary, sent: Sent, q: MailQuery): boolean => {
    const has = (text: string, part: string): boolean => text.toLowerCase().includes(part.toLowerCase())
    return (!q.from || has(m.from, q.from)) && (!q.subject || has(m.subject, q.subject))
      && (!q.text || has(`${m.from} ${m.subject} ${sent.body ?? ''} ${m.attachments.join(' ')}`, q.text))
      && (!q.since || m.sentOn >= q.since) && (!q.before || m.sentOn < q.before) && (!q.messageId || m.messageId === q.messageId) && (!q.uid || m.uid === q.uid)
      && (!q.raw || this.gmail) && (!q.gmailThread || this.threads[m.subject] === q.gmailThread) && (!q.gmailMessage || this.threads[m.subject] === q.gmailMessage) && (!q.any || q.any.some(part => this.fits(m, sent, part)))
  }

  reader: MailReader = {
    folders: async () => this.read,
    everyFolder: async () => Object.keys(this.folders),
    gmail: false,
    newSince: async (path, mark, since) => {
      const mail = this.folders[path]!
      const from = mark?.uidValidity === '1' ? mark.lastUid : 0
      return { uidValidity: '1', lastUid: Math.max(from, mail.length), messages: mail.map(this.summary).filter(m => m.uid > from && m.sentOn >= since) }
    },
    within: async () => ({ uidValidity: '1', messages: [], reached: 0, more: false }),
    open: async (path, uid) => { const sent = this.folders[path]?.[uid - 1]; return sent ? eml(sent) : null },
    openById: async (id) => {
      const sent = Object.values(this.folders).flat().find(m => idOf(m) === id)
      return sent ? eml(sent) : null
    },
    find: async (path, query, most) => {
      this.asked.push(query)
      const all = (this.folders[path] ?? []).map((sent, i) => ({ sent, m: this.summary(sent, i) })).filter(({ sent, m }) => this.fits(m, sent, query)).map(x => x.m)
      return { uidValidity: '1', messages: all.slice(-most), more: all.length > most }
    },
  }

  with: WithMail = async (_account, use) => {
    if (this.fails) throw new MailFailed(this.fails)
    return use({ ...this.reader, gmail: this.gmail })
  }
}

describe('where a search looks and how it asks', () => {
  const folder = (path: string, specialUse?: string, flags: string[] = []) => ({ path, specialUse: specialUse ?? '', flags: new Set(flags) })
  it('looks in every folder that opens, also the bin and spam a check leaves out', () => {
    expect(foldersToSearch([folder('INBOX'), folder('Archive', '\\Archive'), folder('Trash', '\\Trash'), folder('Junk', '\\Junk'), folder('Drafts', '\\Drafts'), folder('Old', undefined, ['\\Noselect'])]))
      .toEqual(['INBOX', 'Archive', 'Trash', 'Junk'])
  })
  it('asks Gmail in the folder with everything, plus the bin and spam, so no label repeats it', () => {
    expect(foldersToSearch([folder('INBOX'), folder('[Gmail]/All Mail', '\\All'), folder('[Gmail]/Trash', '\\Trash'), folder('[Gmail]/Spam', '\\Junk'), folder('Receipts')]))
      .toEqual(['[Gmail]/All Mail', '[Gmail]/Trash', '[Gmail]/Spam'])
  })
  it('puts a question in the mail server\'s terms, a day wide on each side', () => {
    expect(toSearch({ from: 'hr@kedai-contoh.example', since: '2026-05-01', before: '2026-07-15' })).toEqual({ from: 'hr@kedai-contoh.example', since: '2026-04-30', before: '2026-07-16' })
    expect(toSearch({ any: [{ subject: 'payslip' }, { text: 'Mei 2026' }] })).toEqual({ or: [{ subject: 'payslip' }, { text: 'Mei 2026' }] })
    expect(toSearch({ messageId: '<a@b.example>' })).toEqual({ header: { 'message-id': '<a@b.example>' } })
    expect(toSearch({ uid: 412 })).toEqual({ uid: '412' })
    expect(toSearch({ raw: 'has:attachment payslip' })).toEqual({ gmraw: 'has:attachment payslip' })
    // The library sends these to Gmail as X-GM-THRID and X-GM-MSGID.
    expect(toSearch({ gmailThread: '1850000000000012345' })).toEqual({ threadId: '1850000000000012345' })
    expect(toSearch({ gmailMessage: '1850000000000012345' })).toEqual({ emailId: '1850000000000012345' })
  })
})

describe('looking for a missed email', () => {
  let db: Db
  let vault: Vault
  let mail: FakeMail
  let me: string
  let box: string
  let job: string

  /** The emails a payroll sends: its subject says nothing a sign knows after March, and its files never do. */
  const slip = (month: string, date: string, subject = `Monthly statement for ${month} 2026`): Sent =>
    ({ subject, date, file: { name: `KC_0042_${month.slice(0, 3)}2026.pdf`, bytes: pdf(`Pay for ${month} 2026`) } })
  const deps = () => ({ withMail: mail.with, today: TODAY })
  const keepDeps = () => ({ withMail: mail.with, reads: false, today: TODAY })
  const check = (judge: JudgeMail | null = null) => checkMailbox(db, KEY, box, { withMail: mail.with, judge, today: TODAY })
  const subjects = (hits: Hit[]): string[] => hits.map(h => h.subject)

  /** Keeps what is waiting and files each as the payslip of the month its subject names, as a reading would. */
  async function keepAsPayslips(): Promise<void> {
    const { waiting } = await listFinds(db, KEY, me)
    await keepFinds(db, vault, waiting.map(w => w.id), keepDeps())
    for (const row of await db.select().from(mailFinds).where(eq(mailFinds.status, 'kept'))) {
      const month = /for (\w+) 2026/.exec((await listRows()).find(r => r.id === row.id)?.subject ?? '')?.[1]
      const period = `2026-${String(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].indexOf(month ?? '') + 1).padStart(2, '0')}`
      for (const documentId of row.documentIds) await db.insert(documentPay).values({ documentId, form: 'payslip', period, year: 2026, grossSen: 500000 }).onConflictDoNothing()
    }
  }
  const SUBJECT_OF = new Map<string, string>()
  async function listRows(): Promise<{ id: string, subject: string }[]> {
    for (const w of (await listFinds(db, KEY, me)).waiting) SUBJECT_OF.set(w.id, w.subject)
    return [...SUBJECT_OF].map(([id, subject]) => ({ id, subject }))
  }

  beforeAll(async () => {
    db = await testDb()
    vault = { dir: await mkdtemp(join(tmpdir(), 'relio-find-')), key: KEY }
  })
  afterAll(async () => { await rm(vault.dir, { recursive: true, force: true }) })
  beforeEach(async () => {
    await emptyTables(db)
    SUBJECT_OF.clear()
    mail = new FakeMail()
    me = (await addTaxpayer(db, { name: 'Aida', birthDate: null, gender: null })).id
    box = await addMailbox(db, KEY, { personId: me, address: 'aida@contoh.example', host: 'mail.contoh.example', password: 'pw' }, mail.with, TODAY)
    job = (await db.insert(incomeSources).values({ personId: me, kind: 'job', name: 'Kedai Contoh', startDate: '2026-01-01' }).returning())[0]!.id
    // March and April came under a subject the signs know, were kept, and read as payslips.
    mail.folders.INBOX = [slip('March', '2026-04-02', 'Payslip for March 2026'), slip('April', '2026-05-04', 'Payslip for April 2026')]
    await check()
    await listRows()
    await keepAsPayslips()
    // Then the payroll changed its subject. May is in the archive, June in the bin, and nothing about either says pay.
    mail.folders.Archive = [slip('May', '2026-06-03'), { subject: 'Office closed on Friday', date: '2026-06-05' }]
    mail.folders.Trash = [slip('June', '2026-07-02')]
    mail.folders.INBOX.push({ from: 'Kedai Lain <promo@lain.example>', subject: 'May 2026 sale', date: '2026-05-20' })
    await check()
    mail.asked = []
  })

  it('misses them in the hourly check, which is why there is a search', async () => {
    expect((await listFinds(db, KEY, me)).waiting).toEqual([])
    const months = (await payslipMonths(db, me, 2026, TODAY))[0]!.months.map(m => m.state)
    expect(months.slice(2, 6)).toEqual(['found', 'found', 'missing', 'missing'])
  })

  it('finds the month by the sender and file names of the payslips already kept, in a folder the check does not read', async () => {
    const found = await lookForPayslips(db, KEY, me, job, ['2026-05', '2026-06'], deps())
    expect(subjects(found.hits)).toEqual(['Monthly statement for June 2026', 'Monthly statement for May 2026'])
    expect(found.hits.map(h => [h.period, h.likely, h.state, h.ref.folder])).toEqual([['2026-06', true, 'new', 'Trash'], ['2026-05', true, 'new', 'Archive']])
    expect(found).toMatchObject({ folders: 3, mailboxes: 1, stuck: [] })
    // The first thing asked is the known sender, within the days a payslip for the month arrives.
    expect(mail.asked[0]).toEqual({ from: 'hr@kedai-contoh.example', since: '2026-05-01', before: '2026-07-15' })
  })

  it('leaves out the months already kept as payslips, other mail from the sender, and mail that only mentions the month', async () => {
    const found = await lookForPayslips(db, KEY, me, job, ['2026-05'], deps())
    expect(subjects(found.hits)).toEqual(['Monthly statement for May 2026'])
  })

  it('keeps what was found through the usual path, once', async () => {
    const { hits } = await lookForPayslips(db, KEY, me, job, ['2026-05', '2026-06'], deps())
    const kept = await keepFound(db, vault, me, hits.map(h => h.ref), true, keepDeps())
    expect(kept.kept).toHaveLength(2)
    expect(kept.already).toBe(0)
    expect(await db.select().from(documents)).toHaveLength(4)
    // Asked again, the same emails are in Records already and nothing is added.
    const again = await keepFound(db, vault, me, hits.map(h => h.ref), true, keepDeps())
    expect(again).toMatchObject({ kept: [], already: 2 })
    expect(await db.select().from(documents)).toHaveLength(4)
    expect(await db.select().from(mailFinds)).toHaveLength(4)
    // Not yet read as payslips, they show as kept, with the file to open, and cannot be ticked.
    const after = await lookForPayslips(db, KEY, me, job, ['2026-05'], deps())
    expect(after.hits.map(h => [h.state, h.likely, h.documentId !== null])).toEqual([['kept', false, true]])
  })

  it('finds an email set aside earlier, marks it, and keeps it when asked', async () => {
    await pickSender(db, box, { sender: 'hr@kedai-contoh.example', words: null }, 'pay')
    mail.folders.INBOX.push(slip('July', '2026-08-03'))
    await check()
    const [waiting] = (await listFinds(db, KEY, me)).waiting
    await dismissFinds(db, KEY, [waiting!.id], false)
    const found = await lookForPayslips(db, KEY, me, job, ['2026-07'], deps())
    expect(found.hits.map(h => [h.subject, h.state, h.likely])).toEqual([['Monthly statement for July 2026', 'aside', false]])
    const kept = await keepFound(db, vault, me, [found.hits[0]!.ref], true, keepDeps())
    expect(kept.kept).toEqual([waiting!.id])
    expect((await db.select().from(mailFinds).where(eq(mailFinds.id, waiting!.id)))[0]).toMatchObject({ status: 'kept' })
  })

  it('offers once to always pick up a sender the signs missed, and the hourly check then does', async () => {
    const { hits } = await lookForPayslips(db, KEY, me, job, ['2026-05', '2026-06'], deps())
    const { offers } = await keepFound(db, vault, me, hits.map(h => h.ref), true, keepDeps())
    expect(offers).toEqual([{ mailboxId: box, sender: 'hr@kedai-contoh.example', senderName: 'Kedai Contoh HR', words: 'monthly statement for', what: 'pay' }])
    const id = await pickSender(db, box, offers[0]!, offers[0]!.what)
    expect((await listMailboxes(db))[0]!.picked).toEqual([{ id, sender: 'hr@kedai-contoh.example', words: 'monthly statement for' }])

    mail.folders.INBOX.push(slip('July', '2026-08-03'), { subject: 'Office closed on Monday', date: '2026-08-04' })
    // An AI service that sees nothing in it does not overrule what the person asked for.
    await check(async () => ({ what: null, vendor: null, totalSen: null, reliefCode: null }))
    expect((await listFinds(db, KEY, me)).waiting.map(w => [w.subject, w.what])).toEqual([['Monthly statement for July 2026', 'pay']])
    // With the rule in place there is nothing more to offer.
    const july = await lookForPayslips(db, KEY, me, job, ['2026-07'], deps())
    expect((await keepFound(db, vault, me, july.hits.map(h => h.ref), true, keepDeps())).offers).toEqual([])

    await unpickSender(db, id)
    mail.folders.INBOX.push(slip('August', '2026-09-02'))
    await check()
    expect((await listFinds(db, KEY, me)).waiting).toEqual([])
  })

  it('keeps a locked payslip an AI service could not see into', async () => {
    mail.folders.INBOX.push({ subject: 'Payslip for September 2026', date: '2026-10-02', file: { name: 'KC_0042_Sep2026.pdf', bytes: lockedPdf(['Pay for September'], 'secret') } })
    mail.folders.INBOX.push({ subject: 'Payroll newsletter', date: '2026-10-03' })
    await check(async () => ({ what: null, vendor: null, totalSen: null, reliefCode: null }))
    expect((await listFinds(db, KEY, me)).waiting.map(w => [w.subject, w.locked])).toEqual([['Payslip for September 2026', true]])
  })

  it('looks for what was typed, in a month when one is given', async () => {
    const found = await lookForMail(db, KEY, me, 'kedai lain', null, deps())
    expect(subjects(found.hits)).toEqual(['May 2026 sale'])
    expect(found.hits[0]).toMatchObject({ likely: false, state: 'new', sender: 'promo@lain.example', senderName: 'Kedai Lain' })
    expect(subjects((await lookForMail(db, KEY, me, 'monthly statement', '2026-07', deps())).hits)).toEqual(['Monthly statement for June 2026'])
    // Kept from here it is an ordinary email, and its sender can be picked up from now on.
    const kept = await keepFound(db, vault, me, [found.hits[0]!.ref], false, keepDeps())
    expect(kept.offers).toEqual([{ mailboxId: box, sender: 'promo@lain.example', senderName: 'Kedai Lain', words: 'sale', what: 'receipt' }])
  })

  it('finds a bank\'s notice of money received on purpose, keeps it as that, and never offers to pick its sender up always', async () => {
    mail.folders.INBOX.push({ from: 'Bank Contoh <no-reply@bank-contoh.example>', subject: 'Funds received in your account', date: '2026-10-19', body: 'You have received RM 380.00 from KEDAI ACARA on 19/10/2026.' })
    const found = await lookForMail(db, KEY, me, 'bank-contoh', null, deps())
    expect(subjects(found.hits)).toEqual(['Funds received in your account'])
    const kept = await keepFound(db, vault, me, [found.hits[0]!.ref], false, keepDeps())
    expect(kept.kept).toHaveLength(1)
    expect(kept.offers).toEqual([])
    expect((await db.select().from(documents)).filter(d => d.kind === 'transfer')).toHaveLength(1)
  })

  it('uses what a pasted link holds and never opens it', async () => {
    expect(subjects((await lookForMail(db, KEY, me, 'https://mail.google.com/mail/u/0/#search/office+closed', null, deps())).hits)).toEqual(['Office closed on Friday'])
    const byNumber = await lookForMail(db, KEY, me, 'https://webmail.contoh.example/roundcube/?_task=mail&_mbox=Archive&_uid=1&_action=show', null, deps())
    expect(byNumber.hits.map(h => [h.subject, h.likely, h.mailbox])).toEqual([['Monthly statement for May 2026', true, 'aida@contoh.example']])
    expect(byNumber).toMatchObject({ folders: 1, mailboxes: 1, misses: { noId: 0, noMailbox: 0, notFound: 0 } })
    // Webmail under another name still means the only mailbox that is not Gmail.
    expect(subjects((await lookForMail(db, KEY, me, 'https://cpanel.hos-lain.example:2096/3rdparty/roundcube/?_task=mail&_mbox=Archive&_uid=1', null, deps())).hits)).toEqual(['Monthly statement for May 2026'])
    expect(subjects((await lookForMail(db, KEY, me, '<Monthly-statement-for-June-2026@kedai-contoh.example>', null, deps())).hits)).toEqual(['Monthly statement for June 2026'])
    mail.asked = []
    // A link with nothing to go on asks no mail server anything, and says which kind of nothing.
    expect(await lookForMail(db, KEY, me, 'https://mail.google.com/mail/u/0/#inbox', null, deps())).toMatchObject({ hits: [], mailboxes: 0, misses: { noId: 1, noMailbox: 0, notFound: 0 } })
    expect(mail.asked).toEqual([])
    // An email that is not there is said to be not found.
    expect(await lookForMail(db, KEY, me, 'https://webmail.contoh.example/?_task=mail&_mbox=Archive&_uid=99', null, deps())).toMatchObject({ hits: [], misses: { noId: 0, noMailbox: 0, notFound: 1 } })
  })

  it('goes straight to the emails of Gmail links, several at once, and keeps a bank notice from one as money received', async () => {
    const link = (id: string): string => `https://mail.google.com/mail/u/0/?view=pt&permthid=thread-f:${id}`
    // Without a Gmail mailbox there is nowhere to ask.
    expect(await lookForMail(db, KEY, me, link('1850000000000000001'), null, deps())).toMatchObject({ hits: [], misses: { noId: 0, noMailbox: 1, notFound: 0 } })
    expect(mail.asked).toEqual([])

    mail.gmail = true
    mail.folders.INBOX.push({ from: 'Bank Contoh <no-reply@bank-contoh.example>', subject: 'Funds received in your account', date: '2026-10-19', body: 'You have received RM 380.00 from KEDAI ACARA on 19/10/2026.' })
    mail.threads = { 'Funds received in your account': '1850000000000000001', 'Monthly statement for May 2026': '1850000000000000002' }
    const found = await lookForMail(db, KEY, me, `${link('1850000000000000001')}\n${link('1850000000000000002')}\n${link('1850000000000000003')}`, null, deps())
    expect(found.hits.map(h => [h.subject, h.likely, h.mailbox]).sort()).toEqual([['Funds received in your account', true, 'aida@contoh.example'], ['Monthly statement for May 2026', true, 'aida@contoh.example']])
    expect(found.misses).toEqual({ noId: 0, noMailbox: 0, notFound: 1 })
    expect(mail.asked).toContainEqual({ gmailThread: '1850000000000000001' })

    const kept = await keepFound(db, vault, me, found.hits.map(h => h.ref), false, keepDeps())
    expect(kept.kept).toHaveLength(2)
    // The bank's notice waits under Money received for the person to say what it is, and its sender is not offered.
    expect(kept.received).toHaveLength(1)
    expect(kept.offers.map(o => o.sender)).toEqual(['hr@kedai-contoh.example'])
  })

  it('says which mailbox could not be searched, and does not try a refused password again', async () => {
    await db.update(mailboxes).set({ problem: 'signIn' }).where(eq(mailboxes.id, box))
    const found = await lookForPayslips(db, KEY, me, job, ['2026-05'], deps())
    expect(found).toMatchObject({ hits: [], mailboxes: 0, stuck: [{ id: box, address: 'aida@contoh.example', problem: 'signIn' }] })
    expect(mail.asked).toEqual([])
  })
})
