import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Canvas, PDFDocument } from '@napi-rs/canvas'
import { eq as sqlEq } from 'drizzle-orm'
import { createError } from 'h3'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../db/client'
import { documentPay, documentReadings, documents, filePasswordUses } from '../db/schema'
import { payslipProblems, payslipsToRead } from '../app/utils/read-many'
import { REFUSED, ReadingFailed, type ServiceModel } from '../server/lib/ai-service'
import { askWith, type AskModel, type ModelAnswer } from '../server/lib/ask-model'
import { listDocuments, saveDetails, type Vault } from '../server/services/documents'
import { addSource } from '../server/services/income'
import { payslipMonths, unreadPayslips } from '../server/services/payslips'
import { addTaxpayer } from '../server/services/people'
import { failureLog, failureOf, leaveUnread, removeTypedPay, shortfallOf, typePay, unreadReasons } from '../server/services/read-outcome'
import { addDocument, readWithProvider, unlockDocument } from '../server/services/reading'
import { checkYear } from '../server/services/year-checks'
import { problemLine, retryHelps } from '../shared/read-problems'
import { emptyTables, testDb } from './db'
import { lockedPdf } from './locked-pdf'

const TODAY = '2026-12-27'
const PAYSLIP = ['Contoso Sdn Bhd', 'Payslip for March 2026', 'Basic Salary 7,000.00', 'Gross Pay 7,000.00', 'EPF 770.00', 'SOCSO 41.65', 'PCB 317.50']

/** One page of text, as a payroll system prints it. */
async function textPdf(lines: string[]): Promise<Buffer> {
  const doc = new PDFDocument()
  const page = doc.beginPage(595, 842)
  page.font = '14px Helvetica'
  lines.forEach((line, i) => page.fillText(line, 40, 60 + i * 24))
  doc.endPage()
  return doc.close()
}

/** A page that is one picture and no text, as a scanner or a phone's "scan to PDF" makes. */
async function scanPdf(shade: number): Promise<Buffer> {
  const picture = new Canvas(200, 280)
  const paint = picture.getContext('2d')
  paint.fillStyle = `rgb(${shade}, ${shade}, ${shade})`
  paint.fillRect(0, 0, 200, 280)
  paint.fillStyle = 'black'
  for (let y = 30; y < 260; y += 20) paint.fillRect(20, y, 160, 3)
  const doc = new PDFDocument()
  doc.beginPage(595, 842).drawImage(picture, 0, 0, 595, 842)
  doc.endPage()
  return doc.close()
}

const pay = { employer: 'Contoso Sdn Bhd', employerTaxNo: null, employerEpfNo: null, form: 'payslip', period: '2026-03', year: '2026', gross: '7000.00', basic: '7000.00', pcb: '317.50', epf: '770.00', socso: '41.65' } as const
const answer = (over: Partial<ModelAnswer> = {}): ModelAnswer =>
  ({ kind: 'income', vendor: 'Contoso Sdn Bhd', date: '2026-03-31', total: '5870.85', currency: 'MYR', reference: null, reliefCode: null, premiums: [], pay, credit: null, ...over })
const says = (over: Partial<ModelAnswer> = {}): AskModel => async () => answer(over)
const fails = (error: unknown): AskModel => async () => { throw error }

describe('why a reading failed', () => {
  it('sorts every cause into the kind of failure the person can act on', () => {
    expect(failureOf(createError({ statusCode: 423, statusMessage: 'This file is locked. Type its password first.' }))).toMatchObject({ problem: 'locked', stage: 'lock' })
    expect(failureOf(new ReadingFailed('textOnly'))).toMatchObject({ problem: 'scan', stage: 'text' })
    for (const reason of ['busy', 'unreachable', 'credit', 'key', 'model'] as const) {
      expect(failureOf(new ReadingFailed(reason))).toMatchObject({ problem: 'service', detail: reason, stage: 'ask' })
    }
    expect(failureOf(new ReadingFailed('unreadable', undefined, { stage: 'answer', cause: REFUSED }))).toMatchObject({ problem: 'service', detail: 'refused' })
    expect(failureOf(new ReadingFailed('unreadable', undefined, { stage: 'answer', cause: 'reply not in the shape asked for' }))).toMatchObject({ problem: 'unreadable', stage: 'answer' })
    expect(failureOf(new ReadingFailed('unreadable', undefined, { stage: 'pages', cause: 'no page could be drawn' }))).toMatchObject({ problem: 'unreadable', stage: 'pages' })
    // A damaged file has its own notice, and anything else is a fault of the app: both are logged and not kept as a reading.
    expect(failureOf(createError({ statusCode: 409, statusMessage: '"Slip.pdf" is damaged or missing.' }))).toMatchObject({ problem: null, stage: 'file', cause: 'H3Error 409' })
    expect(failureOf(new TypeError('Aina earns RM 7,000'))).toEqual({ problem: null, detail: null, stage: 'keep', cause: 'TypeError' })
  })

  it('says what an income document still lacks after a reading that came back', () => {
    const figures = { form: 'payslip' as const, period: '2026-03', totalSen: 7000_00, pcbSen: 317_50, epfSen: 770_00, socsoSen: 41_65 }
    expect(shortfallOf({ kind: 'income', pay: figures })).toBeNull()
    expect(shortfallOf({ kind: 'income', pay: null })).toEqual({ problem: 'notPayslip', detail: null })
    expect(shortfallOf({ kind: 'income', pay: { ...figures, form: 'other', totalSen: null, pcbSen: null, epfSen: null, socsoSen: null } })).toEqual({ problem: 'notPayslip', detail: null })
    expect(shortfallOf({ kind: 'income', pay: { ...figures, totalSen: null } })).toEqual({ problem: 'missing', detail: 'gross' })
    expect(shortfallOf({ kind: 'income', pay: { ...figures, period: null } })).toEqual({ problem: 'missing', detail: 'month' })
    expect(shortfallOf({ kind: 'income', pay: { ...figures, totalSen: null, period: null } })).toEqual({ problem: 'missing', detail: 'gross,month' })
    // A yearly statement has no month, and a receipt has no pay.
    expect(shortfallOf({ kind: 'income', pay: { ...figures, form: 'EA', period: null } })).toBeNull()
    expect(shortfallOf({ kind: 'receipt', pay: null })).toBeNull()
  })

  it('logs the document, the stage and the class of error, and nothing the error says', () => {
    const line = failureLog('1c251371-6997-493b-91ae-cbcc73db7dae', failureOf(new ReadingFailed('busy', 'Aina earns RM 7,000', { stage: 'ask', cause: 'APICallError 429' })))
    expect(line).toBe('reading: document 1c251371-6997-493b-91ae-cbcc73db7dae failed at ask (APICallError 429): service')
  })

  it('has one line for each cause, and knows which a retry cannot change', () => {
    const deepseek = { name: 'DeepSeek', readsPhotos: false }
    const line = (problem: Parameters<typeof problemLine>[0]['problem'], detail: string | null = null) => problemLine({ problem, detail }, deepseek)
    expect(line('locked')).toBe('This PDF is locked. Enter its password.')
    expect(line('scan')).toBe('This is a scan with no text. DeepSeek cannot read pictures.')
    expect(line('service', 'unreachable')).toBe('The AI service did not answer in time.')
    expect(line('service', 'refused')).toBe('The AI service refused to read this.')
    expect(line('service', 'credit')).toBe('The AI service says this account has no credit left.')
    expect(line('unreadable')).toBe('The AI service could not make sense of this file.')
    expect(line('notPayslip')).toBe('This does not look like a payslip.')
    expect(line('missing', 'gross')).toBe('Could not find gross pay on it.')
    expect(line('missing', 'gross,month')).toBe('Could not find gross pay or the month on it.')
    expect((['locked', 'scan', 'notPayslip', 'missing', 'left'] as const).map(problem => retryHelps({ problem }, false))).toEqual([false, false, false, false, false])
    expect((['service', 'unreadable'] as const).map(problem => retryHelps({ problem }, false))).toEqual([true, true])
    // A scan is worth sending again once the service in use can read pictures.
    expect(retryHelps({ problem: 'scan' }, true)).toBe(true)
    expect(retryHelps(null, false)).toBe(true)
  })
})

describe('a document that could not be read', () => {
  let db: Db
  let vault: Vault
  let person: string
  let root: string
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  beforeAll(async () => {
    db = await testDb()
    root = await mkdtemp(join(tmpdir(), 'relio-readfail-'))
    vault = { dir: join(root, 'documents'), key: 'k'.repeat(32), backupRunningFile: join(root, 'running') }
  })
  beforeEach(async () => {
    await emptyTables(db)
    warn.mockClear()
    person = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  })
  afterEach(() => { vi.unstubAllGlobals() })
  afterAll(() => rm(root, { recursive: true, force: true }))

  let n = 0
  /** Kept as income, the way a payslip from an email is. */
  async function keep(bytes: Buffer): Promise<string> {
    const { id } = await addDocument(db, vault, { personId: person, year: 2026, fileName: `slip-${n++}.pdf`, bytes }, TODAY)
    await saveDetails(db, vault, id, { kind: 'income' })
    return id
  }
  const listed = () => listDocuments(db, vault, { personId: person, year: 2026 })
  const readingOf = async (id: string) => (await db.select().from(documentReadings).where(eqId(id)))[0]
  const eqId = (id: string) => sqlEq(documentReadings.documentId, id)
  const logged = (): string[] => warn.mock.calls.map(([line]) => String(line))
  const textOnly: ServiceModel = { kind: 'deepseek', address: null, key: 'sk-test-0000', model: 'chat', readsPhotos: false }

  it('keeps why each reading failed, says it in the log, and stops offering what a retry cannot fix', async () => {
    const locked = await keep(lockedPdf(PAYSLIP, 'S1234'))
    const scan = await keep(await scanPdf(250))
    const quiet = await keep(await textPdf([...PAYSLIP, 'Slip 3']))
    const invoice = await keep(await textPdf(['Fabrikam Studio', 'Invoice 0042', 'Design work for November', 'Total RM 3,200.00']))
    const noMonth = await keep(await textPdf([...PAYSLIP.filter(l => !l.includes('March')), 'Slip 5']))
    const fine = await keep(await textPdf([...PAYSLIP, 'Slip 6']))
    // Nothing reaches the service for a locked file, or for a scan when the service reads text only.
    const sent = vi.fn<typeof fetch>(async () => { throw new Error('nothing may be sent') })
    await expect(readWithProvider(db, vault, locked, askWith(textOnly, { fetch: sent, maxRetries: 0 }), TODAY)).rejects.toMatchObject({ statusCode: 423 })
    await expect(readWithProvider(db, vault, scan, askWith(textOnly, { fetch: sent, maxRetries: 0 }), TODAY)).rejects.toMatchObject({ reason: 'textOnly' })
    expect(sent).not.toHaveBeenCalled()
    await expect(readWithProvider(db, vault, quiet, fails(new ReadingFailed('unreachable', undefined, { stage: 'ask', cause: 'TimeoutError' })), TODAY)).rejects.toBeInstanceOf(ReadingFailed)
    expect((await readWithProvider(db, vault, invoice, says({ kind: 'other', vendor: 'Fabrikam Studio', pay: null }), TODAY)).shortfall).toEqual({ problem: 'notPayslip', detail: null })
    expect((await readWithProvider(db, vault, noMonth, says({ date: null, pay: { ...pay, period: null } }), TODAY)).shortfall).toEqual({ problem: 'missing', detail: 'month' })
    expect((await readWithProvider(db, vault, fine, says(), TODAY)).shortfall).toBeNull()

    const items = await listed()
    const reading = (id: string) => { const r = items.find(d => d.id === id)?.reading; return r ? [r.problem, r.detail] : null }
    expect([locked, scan, quiet, invoice, noMonth, fine].map(reading)).toEqual([['locked', null], ['scan', null], ['service', 'unreachable'], ['notPayslip', null], ['missing', 'month'], null])
    expect(items.find(d => d.id === quiet)?.reading?.triedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    // One line each, with the document's ID, the stage and the class of error only.
    const lines = logged()
    expect(lines).toContain(`reading: document ${locked} failed at lock (PasswordException): locked`)
    expect(lines).toContain(`reading: document ${scan} failed at text (no text layer): scan`)
    expect(lines).toContain(`reading: document ${quiet} failed at ask (TimeoutError): service`)
    expect(lines).toContain(`reading: document ${invoice} failed at answer (no pay in the answer): notPayslip`)
    expect(lines.join('\n')).not.toMatch(/Contoso|Fabrikam|7,000|S1234/)

    // "Read N payslips" sends only the one the service may answer next time. The rest are listed with what to do.
    expect(payslipsToRead(items, new Set(), false)).toEqual([quiet])
    expect(payslipsToRead(items, new Set(), true).sort()).toEqual([quiet, scan].sort())
    expect(payslipProblems(items).map(d => d.id).sort()).toEqual([locked, scan, quiet, invoice, noMonth].sort())
    // What still waits for a reading is counted, by why. One that is not a payslip is not waiting for anything.
    expect(await unreadReasons(db, person, 2026)).toEqual({ locked: 1, scan: 1, service: 1, notPayslip: 1 })
    expect(await unreadPayslips(db, person, 2026)).toBe(3)
    const [finding] = (await checkYear(db, person, 2026, { today: TODAY, now: new Date(`${TODAY}T04:00:00.000Z`) })).filter(f => f.kind === 'documentsNotRead')
    expect(finding?.detail).toBe('3 pay documents have no figures read (1 is locked and needs its password, 1 is a scan the AI service cannot read, 1 got no answer from the AI service).')

    // A reading that succeeds forgets the failure.
    await readWithProvider(db, vault, quiet, says({ pay: { ...pay, period: '2026-04' } }), TODAY)
    expect(await readingOf(quiet)).toBeUndefined()
  })

  it('sends a scan as pictures of its pages to a service that reads them', async () => {
    const scan = await keep(await scanPdf(240))
    const kinds: string[] = []
    const reply = { choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(answer()) } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }
    const fetchStub: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { messages: { content: unknown }[] }
      for (const part of body.messages.flatMap(m => Array.isArray(m.content) ? m.content as { type: string }[] : [])) kinds.push(part.type)
      return new Response(JSON.stringify(reply), { headers: { 'content-type': 'application/json' } })
    }
    const result = await readWithProvider(db, vault, scan, askWith({ ...textOnly, readsPhotos: true }, { fetch: fetchStub, maxRetries: 0 }), TODAY)
    expect(kinds).toContain('image_url')
    expect(result.pay?.totalSen).toBe(7000_00)
    expect(await readingOf(scan)).toBeUndefined()
  })

  it('counts figures typed for a locked file exactly like figures that were read, from that document', async () => {
    const job = await addSource(db, { personId: person, kind: 'job', name: 'Contoso Sdn Bhd', startDate: '2026-01-01', endDate: null })
    const read = await keep(await textPdf([...PAYSLIP, 'Read']))
    await readWithProvider(db, vault, read, says({ pay: { ...pay, period: '2026-02' } }), TODAY)
    const locked = await keep(lockedPdf(PAYSLIP, 'S1234'))
    await expect(readWithProvider(db, vault, locked, says(), TODAY)).rejects.toMatchObject({ statusCode: 423 })
    expect(await unreadPayslips(db, person, 2026)).toBe(1)

    await typePay(db, locked, { period: '2026-03', grossSen: 7000_00, basicSen: 7000_00, pcbSen: 317_50, epfSen: 770_00, socsoSen: 41_65 })
    const [slips] = await payslipMonths(db, person, 2026, TODAY)
    expect(slips?.sourceId).toBe(job.id)
    const [february, march] = [slips?.months[1], slips?.months[2]]
    // The typed month is the read month in everything but which document it comes from.
    expect(march).toEqual({ ...february, documentIds: [locked] })
    expect(march).toMatchObject({ state: 'found', grossSen: 7000_00, basicSen: 7000_00, slips: 1 })
    expect(slips).toMatchObject({ found: 2, pcbSen: 635_00, epfSen: 1540_00, socsoSen: 83_30 })
    const item = (await listed()).find(d => d.id === locked)
    expect(item).toMatchObject({ reading: { problem: 'locked' }, pay: { typed: true, period: '2026-03', form: 'payslip', grossSen: 7000_00 } })
    expect(await unreadPayslips(db, person, 2026)).toBe(0)
    expect(payslipsToRead(await listed(), new Set(), false)).toEqual([])
    expect(payslipProblems(await listed())).toEqual([])

    // A later reading does not replace what the person typed.
    await unlockDocument(db, vault, locked, 'S1234', TODAY)
    await readWithProvider(db, vault, locked, says({ pay: { ...pay, gross: '1.00' } }), TODAY)
    expect((await db.select().from(documentPay).where(sqlEq(documentPay.documentId, locked)))[0]).toMatchObject({ grossSen: 7000_00, typed: true })
    // Undo takes typed figures away, and never ones a reading kept.
    await removeTypedPay(db, read)
    await removeTypedPay(db, locked)
    expect((await db.select({ id: documentPay.documentId }).from(documentPay)).map(r => r.id)).toEqual([read])
    // With the figures gone the scan is listed again as a scan, and still not sent to a service that cannot read it.
    const scan = await keep(await scanPdf(220))
    await expect(readWithProvider(db, vault, scan, fails(new ReadingFailed('textOnly')), TODAY)).rejects.toBeInstanceOf(ReadingFailed)
    const figures = { period: '2026-05', grossSen: 7000_00, basicSen: null, pcbSen: null, epfSen: null, socsoSen: null }
    await typePay(db, scan, figures)
    expect(payslipProblems(await listed()).map(d => d.id)).toEqual([])
    await removeTypedPay(db, scan)
    expect(payslipProblems(await listed()).map(d => [d.id, d.reading.problem])).toEqual([[scan, 'scan']])
    // The file that was locked opens now, so it is the only one worth sending.
    expect(payslipsToRead(await listed(), new Set(), false)).toEqual([locked])
    await expect(typePay(db, (await addDocument(db, vault, { personId: person, year: 2026, fileName: 'r.pdf', bytes: await textPdf(['Sentosa Dental', 'Total RM 250.00']) }, TODAY)).id, { period: '2026-03', grossSen: 1, basicSen: null, pcbSen: null, epfSen: null, socsoSen: null }))
      .resolves.toBeUndefined()
  })

  it('reads a file kept while it was locked, as soon as its password is learnt from another file', async () => {
    const first = await keep(lockedPdf([...PAYSLIP, 'December'], 'S1234'))
    const other = await keep(lockedPdf([...PAYSLIP, 'Elsewhere'], 'another'))
    expect((await readingOf(first))?.problem).toBe('locked')
    expect(logged()).toContain(`reading: document ${first} failed at lock (PasswordException): locked`)
    const second = await keep(lockedPdf([...PAYSLIP, 'January'], 'S1234'))
    await unlockDocument(db, vault, second, 'S1234', TODAY)
    const rows = await db.select().from(documents)
    expect(rows.find(d => d.id === first)?.readText).not.toBeNull()
    expect(rows.find(d => d.id === other)?.readText).toBeNull()
    expect(await readingOf(first)).toBeUndefined()
    expect((await readingOf(other))?.problem).toBe('locked')
    expect((await db.select().from(filePasswordUses)).map(u => u.documentId).sort()).toEqual([first, second].sort())
    // So the next "Read N payslips" sends it, and it opens.
    expect(payslipsToRead(await listed(), new Set(), false).sort()).toEqual([first, second].sort())
    expect((await readWithProvider(db, vault, first, says(), TODAY)).pay?.totalSen).toBe(7000_00)
  })

  it('lets a document that is not a payslip be left as it is, and forgets that once it is something else', async () => {
    const invoice = await keep(await textPdf(['Fabrikam Studio', 'Invoice 0042', 'Total RM 3,200.00']))
    await expect(leaveUnread(db, invoice, true)).rejects.toMatchObject({ statusCode: 409 })
    await readWithProvider(db, vault, invoice, says({ kind: 'other', pay: null }), TODAY)
    await leaveUnread(db, invoice, true)
    expect(payslipProblems(await listed())).toEqual([])
    expect(payslipsToRead(await listed(), new Set(), true)).toEqual([])
    expect(await unreadReasons(db, person, 2026)).toEqual({})
    // Reading it again from its own page finds the same, and does not bring the notice back.
    await readWithProvider(db, vault, invoice, says({ kind: 'other', pay: null }), TODAY)
    expect((await readingOf(invoice))?.problem).toBe('left')
    await leaveUnread(db, invoice, false)
    expect(payslipProblems(await listed()).map(d => d.id)).toEqual([invoice])
    await saveDetails(db, vault, invoice, { kind: 'other' })
    expect(await readingOf(invoice)).toBeUndefined()
  })
})
