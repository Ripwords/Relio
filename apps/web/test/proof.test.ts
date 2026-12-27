import { randomUUID } from 'node:crypto'
import { and, eq, isNotNull } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { documentLinks, documentPay, documentRefusals, documents, incomeEvents, sourceYears, transfers } from '../db/schema'
import { addClaim, claimsIn } from '../server/services/claims'
import { findDocument } from '../server/services/documents'
import { addEvent, addSource, setSourceYear } from '../server/services/income'
import { payslipJobOffers } from '../server/services/payslip-jobs'
import { payslipMonths } from '../server/services/payslips'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { linkProof, matchEveryone, matchProofs, proofIn, restoreProof, unlinkProof } from '../server/services/proof'
import { acceptTransfers } from '../server/services/transfers'
import { yearView } from '../server/services/year'
import { matchProof, numbersIn, type Figure, type Paper } from '../shared/proof-match'
import type { RecordKind } from '../shared/records'
import { RM, emptyTables, testDb } from './db'

const TODAY = '2026-12-27'
let db: Db
let personId: string
beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  personId = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  await savePersonYear(db, personId, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
})

const paid = (over: Partial<Figure> = {}): Figure => ({ id: 'f1', kind: 'paid', amountSen: RM(6120), date: '2026-11-09', year: 2026, label: 'Freelance invoice 000004', names: ['Freelance'], ...over })
const paper = (id: string, over: Partial<Paper> = {}): Paper => ({ id, kind: 'income', totalSen: RM(6120), date: '2026-10-20', year: 2026, vendor: null, text: 'invoice.pdf', used: false, ...over })

describe('which document is a figure\u2019s proof', () => {
  it('links the one document whose amount and invoice number agree', () => {
    expect(matchProof([paid()], [paper('a', { text: 'Invoice no. 000004 total 6,120.00' })]).get('f1')).toEqual({ auto: 'a', possible: [] })
  })

  it('links the one document whose amount, day and payer agree', () => {
    const figure = paid({ label: 'Contoso retainer', names: ['Side work'] })
    expect(matchProof([figure], [paper('a', { vendor: 'CONTOSO SDN BHD' })]).get('f1')).toEqual({ auto: 'a', possible: [] })
  })

  it('links nothing when two documents are equally good, and offers both', () => {
    const figure = paid({ label: 'Contoso retainer' })
    const found = matchProof([figure], [paper('a', { vendor: 'Contoso Sdn Bhd', date: '2026-11-01' }), paper('b', { vendor: 'Contoso', date: '2026-10-01' })]).get('f1')
    expect(found).toEqual({ auto: null, possible: ['a', 'b'] })
  })

  it('only offers a document that agrees on the amount and the day alone', () => {
    expect(matchProof([paid({ label: null })], [paper('a')]).get('f1')).toEqual({ auto: null, possible: ['a'] })
  })

  it('never matches an amount that is one sen off', () => {
    const papers = [paper('a', { totalSen: RM(6120) + 1, text: 'Invoice 000004' }), paper('b', { totalSen: RM(6120) - 1, vendor: 'Freelance' })]
    expect(matchProof([paid()], papers).get('f1')).toEqual({ auto: null, possible: [] })
  })

  it('takes the invoice number in the label over a neighbour with the same amount, day and payer', () => {
    const papers = [paper('neighbour', { vendor: 'Freelance', date: '2026-11-08', text: 'Invoice 000003' }), paper('named', { date: '2026-09-01', text: 'INVOICE 000004' })]
    expect(matchProof([paid()], papers).get('f1')).toEqual({ auto: 'named', possible: [] })
  })

  it('never links or offers a pair the person refused', () => {
    const papers = [paper('a', { text: 'Invoice 000004' })]
    expect(matchProof([paid()], papers, new Set(['f1 a'])).get('f1')).toEqual({ auto: null, possible: [] })
  })

  it('only offers a document that is already proof for another figure, or that two figures would both take', () => {
    expect(matchProof([paid()], [paper('a', { text: '000004', used: true })]).get('f1')).toEqual({ auto: null, possible: ['a'] })
    const two = matchProof([paid(), paid({ id: 'f2' })], [paper('a', { text: '000004' })])
    expect([two.get('f1'), two.get('f2')]).toEqual([{ auto: null, possible: ['a'] }, { auto: null, possible: ['a'] }])
  })

  it('keeps to the right kind of document and the right days', () => {
    const kinds: (RecordKind | null)[] = ['receipt', 'tax', 'transfer']
    for (const kind of kinds) expect(matchProof([paid()], [paper('a', { kind, text: '000004' })]).get('f1')?.possible).toEqual([])
    // Nobody has said what it is: offered, never linked by itself.
    expect(matchProof([paid()], [paper('a', { kind: null, text: '000004' })]).get('f1')).toEqual({ auto: null, possible: ['a'] })
    // An invoice dated after its payment, or more than 90 days before it, is not its proof by the day.
    for (const date of ['2026-11-10', '2026-08-10']) expect(matchProof([paid({ label: 'Freelance' })], [paper('a', { vendor: 'Freelance', date })]).get('f1')?.possible).toEqual([])
    const cost = paid({ kind: 'cost', label: 'Printer ink, Fabrikam' })
    expect(matchProof([cost], [paper('a', { kind: 'receipt', vendor: 'Fabrikam', date: '2026-11-11' })]).get('f1')?.auto).toBe('a')
    expect(matchProof([cost], [paper('a', { kind: 'receipt', vendor: 'Fabrikam', date: '2026-11-13' })]).get('f1')?.possible).toEqual([])
  })

  it('reads a year, a short number or the amount itself as no invoice number', () => {
    expect(numbersIn('Invoice 2026 no. 12 / 000004, ref 88123')).toEqual(['000004', '88123'])
    expect(matchProof([paid({ label: 'Paid 6120 in 2026' })], [paper('a', { text: '6120 2026', date: null })]).get('f1')).toEqual({ auto: null, possible: [] })
  })
})

let n = 0
interface Doc { kind?: RecordKind | null, vendor?: string | null, date?: string | null, amount?: number | null, fileName?: string, year?: number }
async function keep({ kind = 'income', vendor = null, date = '2026-10-20', amount = 6120, fileName = 'Scan.pdf', year = 2026 }: Doc = {}): Promise<string> {
  const id = randomUUID()
  await db.insert(documents).values({ id, personId, year, sha256: `hash-${n++}`, mime: 'application/pdf', sizeBytes: 1, fileName, kind, vendor, documentDate: date, totalSen: amount === null ? null : RM(amount) })
  return id
}
const side = async (name = 'Freelance'): Promise<string> => (await addSource(db, { personId, kind: 'side', name, startDate: '2026-01-01', isRegular: true })).id
async function payment(sourceId: string, amount: number, date = '2026-11-09', label: string | null = 'Freelance invoice 000004', kind: 'paid' | 'cost' = 'paid'): Promise<string> {
  await addEvent(db, sourceId, { kind, date, amountSen: RM(amount), label })
  const rows = await db.select().from(incomeEvents).where(eq(incomeEvents.sourceId, sourceId))
  return rows.filter(r => r.amountSen === RM(amount) && r.date === date).at(-1)?.id ?? ''
}
const links = () => db.select({ documentId: documentLinks.documentId, claimId: documentLinks.claimId, sourceId: documentLinks.sourceId, eventId: documentLinks.eventId, auto: documentLinks.auto }).from(documentLinks)
/** Every amount the year shows: income by source, and the tax at both ends of the estimate. */
async function money() {
  const view = await yearView(db, personId, 2026, TODAY)
  return { sources: view.sources.map(s => [s.name, s.sen, s.entriesSen, s.figures]), confirmed: view.confirmed.taxSen, possible: view.possible.taxSen, balance: view.balance }
}

describe('linking figures to their documents', () => {
  it('links a payment to the one invoice it names, once, and changes no money', async () => {
    const source = await side()
    const event = await payment(source, 6120)
    const invoice = await keep({ fileName: 'Invoice-000004.pdf' })
    await keep({ fileName: 'Invoice-000003.pdf', date: '2026-11-01' })
    const before = await money()
    expect(await matchProofs(db, null, personId)).toBe(1)
    expect(await links()).toEqual([{ documentId: invoice, claimId: null, sourceId: null, eventId: event, auto: true }])
    // Running it again, as every start of the server does, links nothing more.
    expect(await matchProofs(db, null, personId)).toBe(0)
    const again = await matchEveryone(db, null)
    expect(again).toMatchObject({ linked: 0, before: { paymentsWith: 1, paymentsWithout: 0, automatic: 1 }, after: again.before })
    expect(await links()).toHaveLength(1)
    expect(await money()).toEqual(before)
    const proof = await proofIn(db, null, personId, 2026)
    expect(proof[event]).toEqual({ documents: [{ id: invoice, title: 'Invoice-000004.pdf', date: '2026-10-20', totalSen: RM(6120), auto: true }], possible: [] })
    // The document names the exact figure it supports.
    expect((await findDocument(db, invoice))?.item.supports).toEqual([{ sourceId: source, sourceName: 'Freelance', auto: true, added: false, event: { id: event, kind: 'paid', date: '2026-11-09', amountSen: RM(6120), label: 'Freelance invoice 000004' } }])
  })

  it('counts before and after the first pass', async () => {
    const source = await side()
    await payment(source, 6120)
    await payment(source, 300, '2026-11-10', 'Cash job')
    await keep({ fileName: 'Invoice-000004.pdf' })
    await keep({ amount: 300, date: '2026-11-05' })
    expect(await matchEveryone(db, null)).toEqual({
      linked: 1,
      before: { paymentsWith: 0, paymentsWithout: 2, claimsWith: 0, claimsWithout: 0, possible: 1, automatic: 0 },
      after: { paymentsWith: 1, paymentsWithout: 1, claimsWith: 0, claimsWithout: 0, possible: 1, automatic: 1 },
    })
  })

  it('links nothing when two documents fit, and offers both for one press', async () => {
    const source = await side()
    const event = await payment(source, 500, '2026-11-09', 'Freelance')
    const [a, b] = [await keep({ amount: 500, vendor: 'Freelance', date: '2026-11-01' }), await keep({ amount: 500, vendor: 'Freelance', date: '2026-10-01' })]
    expect(await matchProofs(db, null, personId)).toBe(0)
    expect((await proofIn(db, null, personId, 2026))[event]?.possible.map(p => p.id)).toEqual([a, b])
    await db.transaction(tx => linkProof(tx, b, { eventId: event }))
    expect(await links()).toEqual([{ documentId: b, claimId: null, sourceId: null, eventId: event, auto: false }])
    expect((await proofIn(db, null, personId, 2026))[event]).toMatchObject({ documents: [{ id: b, auto: false }], possible: [] })
  })

  it('never links again what the person took off, and puts it back exactly on undo', async () => {
    const source = await side()
    const event = await payment(source, 6120)
    const invoice = await keep({ fileName: 'Invoice-000004.pdf' })
    await matchProofs(db, null, personId)
    const before = await links()
    const taken = await unlinkProof(db, invoice, { eventId: event })
    expect(taken).toEqual({ target: { eventId: event }, removed: true, auto: true, payment: null, transfer: null })
    expect(await links()).toEqual([])
    expect(await matchProofs(db, null, personId)).toBe(0)
    expect((await matchEveryone(db, null)).linked).toBe(0)
    expect(await links()).toEqual([])
    // Not offered either: the person said it is not this document.
    expect((await proofIn(db, null, personId, 2026))[event]).toEqual({ documents: [], possible: [] })
    await restoreProof(db, invoice, taken)
    await restoreProof(db, invoice, taken)
    expect(await links()).toEqual(before)
    expect(await db.select().from(documentRefusals)).toEqual([])
    // Linking it by hand also forgets "not this document", and the link is then the person's.
    await unlinkProof(db, invoice, { eventId: event })
    await db.transaction(tx => linkProof(tx, invoice, { eventId: event }))
    expect(await db.select().from(documentRefusals)).toEqual([])
    expect(await links()).toEqual([{ ...before[0], auto: false }])
  })

  it('lets one invoice support two payments, and one payment have two documents', async () => {
    const source = await side()
    const [first, second] = [await payment(source, 3000, '2026-11-01', 'Part 1'), await payment(source, 3120, '2026-11-20', 'Part 2')]
    const [invoice, remittance] = [await keep({ fileName: 'Invoice-000004.pdf' }), await keep({ kind: 'other', amount: 3000, date: null })]
    const before = await money()
    // Neither part is the invoice's amount, so nothing is linked without the person.
    expect(await matchProofs(db, null, personId)).toBe(0)
    await db.transaction(async (tx) => {
      await linkProof(tx, invoice, { eventId: first })
      await linkProof(tx, invoice, { eventId: second })
      await linkProof(tx, remittance, { eventId: first })
    })
    const proof = await proofIn(db, null, personId, 2026)
    expect(proof[first]?.documents.map(d => d.id).sort()).toEqual([invoice, remittance].sort())
    expect(proof[second]?.documents.map(d => d.id)).toEqual([invoice])
    expect((await findDocument(db, invoice))?.item.supports.map(s => s.event?.id).sort()).toEqual([first, second].sort())
    expect(await money()).toEqual(before)
    // Taking it off one payment leaves the other.
    await unlinkProof(db, invoice, { eventId: first })
    expect((await findDocument(db, invoice))?.item.supports.map(s => s.event?.id)).toEqual([second])
    expect(await money()).toEqual(before)
  })

  it('links a claim to its receipt, never a receipt another claim already uses, and changes no tax', async () => {
    const claim = await addClaim(db, { personId, year: 2026, code: 'LIFESTYLE', amountSen: RM(129), claimant: 'self', note: 'Books from Fabrikam', status: 'confirmed' })
    const twin = await addClaim(db, { personId, year: 2026, code: 'LIFESTYLE', amountSen: RM(80), claimant: 'self', note: 'Fabrikam', status: 'confirmed' })
    const receipt = await keep({ kind: 'receipt', vendor: 'Fabrikam Sdn Bhd', amount: 129, date: '2026-03-02' })
    const used = await keep({ kind: 'receipt', vendor: 'Fabrikam Sdn Bhd', amount: 80, date: '2026-03-03' })
    const other = await addClaim(db, { personId, year: 2026, code: 'LIFESTYLE', amountSen: RM(80), claimant: 'self', note: null, status: 'confirmed', documentIds: [used] })
    await keep({ kind: 'receipt', vendor: 'Fabrikam Sdn Bhd', amount: 129, date: '2025-03-02', year: 2025 })
    const before = await money()
    expect(await matchProofs(db, null, personId)).toBe(1)
    const now = await claimsIn(db, personId, 2026)
    expect(now.find(c => c.id === claim.id)?.documentIds).toEqual([receipt])
    expect(now.find(c => c.id === twin.id)?.documentIds).toEqual([])
    expect(now.find(c => c.id === other.id)?.documentIds).toEqual([used])
    expect((await proofIn(db, null, personId, 2026))[twin.id]).toEqual({ documents: [], possible: [] })
    expect(await money()).toEqual(before)
    // Taken off by the person, it stays off.
    await unlinkProof(db, receipt, { claimId: claim.id })
    expect(await matchProofs(db, null, personId)).toBe(0)
    expect((await claimsIn(db, personId, 2026)).find(c => c.id === claim.id)?.documentIds).toEqual([])
    expect(await money()).toEqual(before)
  })
})

describe('taking a document off as proof for an income', () => {
  const jobAt = async (name: string, monthly = 7000): Promise<string> => (await addSource(db, { personId, kind: 'job', name, startDate: '2024-01-01', monthlySen: RM(monthly) })).id
  async function slip(period: string, sourceIds: string[], form: 'payslip' | 'EA' = 'payslip'): Promise<string> {
    const id = await keep({ fileName: 'Payslip.pdf', amount: null, date: null })
    await db.insert(documentPay).values({ documentId: id, form, period: form === 'EA' ? null : period, year: 2026, employer: 'Acme Sdn Bhd', grossSen: RM(7000), pcbSen: RM(300), epfSen: RM(770), socsoSen: RM(40) })
    for (const sourceId of sourceIds) await db.insert(documentLinks).values({ documentId: id, sourceId })
    return id
  }
  const found = async (sourceId: string): Promise<number> => (await payslipMonths(db, personId, 2026, TODAY)).find(j => j.sourceId === sourceId)?.found ?? -1

  it('just removes a plain proof link, and undo puts it back', async () => {
    const source = await side()
    const contract = await keep({ amount: null })
    await db.transaction(tx => linkProof(tx, contract, { sourceId: source }))
    const before = await money()
    const taken = await unlinkProof(db, contract, { sourceId: source })
    expect(taken).toMatchObject({ removed: true, payment: null, transfer: null })
    expect((await findDocument(db, contract))?.item).toMatchObject({ sources: [], supports: [] })
    expect(await money()).toEqual(before)
    await restoreProof(db, contract, taken)
    expect((await findDocument(db, contract))?.item.sources).toEqual([{ id: source, name: 'Freelance' }])
    expect(await money()).toEqual(before)
    // A second press finds nothing to take off, and its undo does nothing.
    await unlinkProof(db, contract, { sourceId: source })
    const nothing = await unlinkProof(db, contract, { sourceId: source })
    expect(nothing.removed).toBe(false)
    await restoreProof(db, contract, nothing)
    expect(await links()).toEqual([])
  })

  it('stops counting a payslip for the job it is taken off, and keeps the figures already accepted', async () => {
    const [acme, other] = [await jobAt('Acme'), await jobAt('Other employer', 3000)]
    const march = await slip('2026-03', [acme, other])
    await setSourceYear(db, acme, 2026, { pcbSen: RM(3600), epfSen: RM(9240), socsoSen: RM(480) })
    const accepted = await db.select().from(sourceYears)
    const before = await money()
    // Attached to both jobs, one payslip is counted in both: this is what was wrong.
    expect([await found(acme), await found(other)]).toEqual([1, 1])
    const taken = await unlinkProof(db, march, { sourceId: other })
    expect([await found(acme), await found(other)]).toEqual([1, 0])
    expect(await db.select().from(sourceYears)).toEqual(accepted)
    expect(await money()).toEqual(before)
    await restoreProof(db, march, taken)
    expect([await found(acme), await found(other)]).toEqual([1, 1])
    expect(await db.select().from(sourceYears)).toEqual(accepted)
    expect(await money()).toEqual(before)
  })

  it('does not hand a payslip back to the only job of its month once the person took it off', async () => {
    const acme = await jobAt('Acme')
    const march = await slip('2026-03', [acme])
    expect(await found(acme)).toBe(1)
    expect(await payslipJobOffers(db, personId)).toEqual([])
    const taken = await unlinkProof(db, march, { sourceId: acme })
    // Without "not this document" the month's only job would count it again at once.
    expect(await found(acme)).toBe(0)
    // It is some other employer's, so it is offered as a job that is not in the records.
    expect((await payslipJobOffers(db, personId)).map(o => o.documentIds)).toEqual([[march]])
    await restoreProof(db, march, taken)
    expect(await found(acme)).toBe(1)
    expect(await payslipJobOffers(db, personId)).toEqual([])
    expect(await db.select().from(documentRefusals)).toEqual([])
  })

  it('keeps the EA totals a person accepted when the form is taken off', async () => {
    const acme = await jobAt('Acme')
    const ea = await slip('', [acme], 'EA')
    await setSourceYear(db, acme, 2026, { totalSen: RM(90_000), pcbSen: RM(3600), epfSen: RM(9900), socsoSen: RM(480) })
    const before = await money()
    const taken = await unlinkProof(db, ea, { sourceId: acme })
    expect(await money()).toEqual(before)
    await restoreProof(db, ea, taken)
    expect(await money()).toEqual(before)
    expect(await links()).toMatchObject([{ documentId: ea, sourceId: acme }])
  })

  it('gives a payslip or EA form to one income at a time, and any other document to several', async () => {
    const [acme, other, freelance] = [await jobAt('Acme'), await jobAt('Other employer', 3000), await side()]
    const march = await slip('2026-03', [acme])
    expect(await db.transaction(tx => linkProof(tx, march, { sourceId: other }))).toEqual({ replaced: [acme] })
    expect([await found(acme), await found(other)]).toEqual([0, 1])
    expect(await links()).toMatchObject([{ documentId: march, sourceId: other }])
    const statement = await keep({ amount: null })
    await db.transaction(tx => linkProof(tx, statement, { sourceId: acme }))
    expect(await db.transaction(tx => linkProof(tx, statement, { sourceId: freelance }))).toEqual({ replaced: [] })
    expect((await findDocument(db, statement))?.item.sources.map(s => s.id).sort()).toEqual([acme, freelance].sort())
  })

  async function notice(amount: number, date: string): Promise<string> {
    const id = await keep({ kind: 'transfer', vendor: 'CONTOSO SDN BHD', amount, date, fileName: 'Credit advice.pdf' })
    await db.insert(transfers).values({ documentId: id, reference: 'INV-7', accountLast4: '0123' })
    return id
  }

  it('takes away the payment a bank notice added, and undo brings both back', async () => {
    const source = await side('Contoso work')
    await payment(source, 1000, '2026-06-01', 'Typed by hand')
    const advice = await notice(464, '2026-07-27')
    await acceptTransfers(db, personId, [advice], { what: 'side', sourceId: source })
    const before = await money()
    const [support] = (await findDocument(db, advice))?.item.supports ?? []
    expect(support).toMatchObject({ sourceId: source, added: true, event: { amountSen: RM(464), date: '2026-07-27' } })
    expect(before.sources).toMatchObject([['Contoso work', RM(1464), RM(1464), {}]])

    const taken = await unlinkProof(db, advice, { eventId: support?.event?.id ?? '' })
    expect(taken).toMatchObject({ removed: true, payment: { sourceId: source, amountSen: RM(464), date: '2026-07-27', label: 'INV-7' }, transfer: { what: 'side', sourceId: source } })
    expect((await money()).sources).toMatchObject([['Contoso work', RM(1000), RM(1000), {}]])
    // Nothing is orphaned: no payment still points at the notice, no link, and the notice waits to be asked about again.
    expect(await db.select().from(incomeEvents).where(isNotNull(incomeEvents.documentId))).toEqual([])
    expect(await links()).toEqual([])
    expect(await db.select({ what: transfers.what, sourceId: transfers.sourceId, decidedAt: transfers.decidedAt }).from(transfers)).toEqual([{ what: null, sourceId: null, decidedAt: null }])
    expect((await findDocument(db, advice))?.item).toMatchObject({ supports: [], transfer: { what: null } })

    await restoreProof(db, advice, taken)
    await restoreProof(db, advice, taken)
    expect(await money()).toEqual(before)
    expect(await db.select({ amountSen: incomeEvents.amountSen, date: incomeEvents.date, label: incomeEvents.label }).from(incomeEvents).where(eq(incomeEvents.documentId, advice))).toEqual([{ amountSen: RM(464), date: '2026-07-27', label: 'INV-7' }])
    expect(await db.select({ what: transfers.what, sourceId: transfers.sourceId }).from(transfers)).toEqual([{ what: 'side', sourceId: source }])
  })

  it('makes a bank notice wait again when it is taken off the job it was pay from, and keeps it to one job', async () => {
    const [acme, other] = [await jobAt('Acme'), await jobAt('Other employer', 3000)]
    const advice = await notice(6500, '2026-07-27')
    // Attached to another job by hand before it was sorted.
    await db.insert(documentLinks).values({ documentId: advice, sourceId: other })
    await acceptTransfers(db, personId, [advice], { what: 'job', sourceId: acme })
    expect(await links()).toMatchObject([{ documentId: advice, sourceId: acme }])
    const before = await money()
    const taken = await unlinkProof(db, advice, { sourceId: acme })
    expect(taken).toMatchObject({ removed: true, payment: null, transfer: { what: 'job', sourceId: acme } })
    expect(await links()).toEqual([])
    expect((await findDocument(db, advice))?.item.transfer).toMatchObject({ what: null, sourceId: null })
    expect(await money()).toEqual(before)
    await restoreProof(db, advice, taken)
    expect(await links()).toMatchObject([{ documentId: advice, sourceId: acme }])
    expect((await findDocument(db, advice))?.item.transfer).toMatchObject({ what: 'job', sourceId: acme })
    expect(await db.select().from(documentLinks).where(and(eq(documentLinks.documentId, advice), eq(documentLinks.sourceId, other)))).toEqual([])
  })
})
