import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { documentLinks, documents, incomeEvents, incomeSources, payerAnswers, transfers } from '../db/schema'
import { takeBackDocuments } from '../server/services/documents'
import { addEvent, addSource, removeSource, setSourceYear } from '../server/services/income'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { acceptTransfers, answerPayer, forgetPayer, listTransfers, undoTransfers, waitingTransfers } from '../server/services/transfers'
import { yearView } from '../server/services/year'
import { transferMonths } from '../shared/transfers'
import { RM, emptyTables, testDb } from './db'

const TODAY = '2026-12-27'
const CONTOSO = 'CONTOSO SDN BHD'
let db: Db
let personId: string
beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  personId = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  for (const year of [2025, 2026]) await savePersonYear(db, personId, year, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
})

/** A notice of money received as Records keeps it once it is read. */
async function received(payer: string | null, date: string | null, amount: number | null, reference: string | null = null): Promise<string> {
  const id = randomUUID()
  await db.insert(documents).values({
    id, personId, year: Number((date ?? '2026').slice(0, 4)), sha256: id, mime: 'application/pdf', sizeBytes: 1, fileName: 'Credit advice.pdf',
    kind: 'transfer', vendor: payer, documentDate: date, totalSen: amount === null ? null : RM(amount),
  })
  await db.insert(transfers).values({ documentId: id, reference, accountLast4: '0123' })
  return id
}
const MONTHLY = [['2026-06-26', 450], ['2026-07-27', 464], ['2026-08-26', 470], ['2026-09-25', 464], ['2026-10-26', 472], ['2026-11-26', 464]] as const
const sixFromContoso = () => Promise.all(MONTHLY.map(([date, amount], i) => received(CONTOSO, date, amount, `INV-${i + 1}`)))
const sources = async (year = 2026) => (await yearView(db, personId, year, TODAY)).sources
const groups = (year = 2026) => listTransfers(db, personId, year)
const sideWork = { what: 'side' as const, isRegular: true }

describe('money received by bank transfer', () => {
  it('is grouped by payer, however the name is printed, and counts for nothing by itself', async () => {
    await sixFromContoso()
    await received('Contoso Sdn. Bhd.', '2026-12-01', 100)
    await received('Fabrikam Enterprise', '2026-12-02', 50)
    const [first, second, ...rest] = await groups()
    expect(first).toMatchObject({ key: 'contoso', payer: CONTOSO, answer: null })
    expect(first?.waiting).toHaveLength(7)
    expect(second).toMatchObject({ key: 'fabrikam enterprise' })
    expect(rest).toEqual([])
    expect(await sources()).toEqual([])
    expect(await waitingTransfers(db, personId, 2026)).toEqual({ count: 8, sen: RM(2934), payers: 2, unanswered: 2, largest: { payer: CONTOSO, count: 7, sen: RM(2884) } })
  })

  it('becomes dated payments of a side income named after the payer, and the year is their sum', async () => {
    const ids = await sixFromContoso()
    await answerPayer(db, personId, 'contoso', CONTOSO, sideWork)
    // Saying what a payer is counts nothing yet.
    expect(await sources()).toEqual([])
    const done = await acceptTransfers(db, personId, ids)
    expect(done.accepted).toHaveLength(6)
    expect(done.left).toEqual([])
    const [source, ...more] = await sources()
    expect(more).toEqual([])
    expect(source).toMatchObject({ kind: 'side', name: CONTOSO, isRegular: true, sen: RM(2784), basis: 'entries', startDate: '2026-06-26' })
    expect(source?.events.map(e => [e.kind, e.date, e.amountSen, e.label])).toEqual(MONTHLY.map(([date, amount], i) => ['paid', date, RM(amount), `INV-${i + 1}`]))
    expect(source?.events.every(e => ids.includes(e.documentId ?? ''))).toBe(true)
    expect(done.made).toEqual([source?.id])
    // The tax follows through income only.
    expect((await yearView(db, personId, 2026, TODAY)).confirmed.incomeSen).toBe(RM(2784))
    expect(transferMonths(source?.events ?? [], 2026).map(m => [m.month, m.sen, m.payments.length])).toEqual([[6, RM(450), 1], [7, RM(464), 1], [8, RM(470), 1], [9, RM(464), 1], [10, RM(472), 1], [11, RM(464), 1]])
  })

  it('never writes over a total the person typed', async () => {
    const ids = await sixFromContoso()
    await answerPayer(db, personId, 'contoso', CONTOSO, sideWork)
    const { made } = await acceptTransfers(db, personId, ids.slice(0, 5))
    await setSourceYear(db, made[0]!, 2026, { totalSen: RM(3000) })
    await acceptTransfers(db, personId, ids.slice(5))
    expect((await sources())[0]).toMatchObject({ sen: RM(3000), basis: 'entered', entriesSen: RM(2784) })
    // Only the person takes their total away.
    await setSourceYear(db, made[0]!, 2026, { totalSen: null })
    expect((await sources())[0]).toMatchObject({ sen: RM(2784), basis: 'entries' })
  })

  it('is suggested the same way when the same payer pays again, and still waits to be accepted', async () => {
    const ids = await sixFromContoso()
    await answerPayer(db, personId, 'contoso', CONTOSO, sideWork)
    const { made } = await acceptTransfers(db, personId, ids)
    const later = await received('Contoso Sdn Bhd', '2026-12-24', 480, 'INV-7')
    const [group] = await groups()
    expect(group?.answer).toEqual({ what: 'side', sourceId: made[0], sourceName: CONTOSO, isRegular: true, isBusiness: null })
    expect(group?.waiting.map(t => t.documentId)).toEqual([later])
    expect((await sources())[0]?.sen).toBe(RM(2784))
    expect(await waitingTransfers(db, personId, 2026)).toMatchObject({ count: 1, sen: RM(480), unanswered: 0 })
    await acceptTransfers(db, personId, [later])
    expect((await sources())[0]?.sen).toBe(RM(3264))
    expect(await count(incomeSources)).toBe(1)
  })

  it('can be undone, which also takes away the income it added and nothing else', async () => {
    const ids = await sixFromContoso()
    await answerPayer(db, personId, 'contoso', CONTOSO, sideWork)
    const done = await acceptTransfers(db, personId, ids)
    await undoTransfers(db, personId, ids, done.made)
    expect(await sources()).toEqual([])
    expect(await count(incomeSources)).toBe(0)
    expect((await groups())[0]?.waiting).toHaveLength(6)
    // The answer about the payer is still remembered, for a side income that is added again when a transfer is accepted.
    expect((await groups())[0]?.answer).toMatchObject({ what: 'side', sourceId: null })
  })

  it('keeps an income that holds anything else when its transfers are undone', async () => {
    const side = await addSource(db, { personId, kind: 'side', name: 'Tutoring', startDate: '2026-01-01', isRegular: true })
    await addEvent(db, side.id, { kind: 'paid', date: '2026-02-01', amountSen: RM(100) })
    const ids = await sixFromContoso()
    await answerPayer(db, personId, 'contoso', CONTOSO, { what: 'side', sourceId: side.id })
    const done = await acceptTransfers(db, personId, ids)
    expect(done.made).toEqual([])
    expect((await sources())[0]?.sen).toBe(RM(2884))
    await undoTransfers(db, personId, ids.slice(0, 2), done.made)
    expect((await sources())[0]?.sen).toBe(RM(2884 - 450 - 464))
    await undoTransfers(db, personId, ids, done.made)
    expect((await sources())[0]).toMatchObject({ name: 'Tutoring', sen: RM(100) })
  })

  it('moves one payment to another income, or leaves it out, without changing the rest', async () => {
    const other = await addSource(db, { personId, kind: 'side', name: 'Tutoring', startDate: '2026-01-01', isRegular: true })
    const ids = await sixFromContoso()
    await answerPayer(db, personId, 'contoso', CONTOSO, sideWork)
    await acceptTransfers(db, personId, ids)
    await acceptTransfers(db, personId, [ids[0]!], { what: 'side', sourceId: other.id })
    const after = await sources()
    expect(after.find(s => s.name === 'Tutoring')?.sen).toBe(RM(450))
    expect(after.find(s => s.name === CONTOSO)?.sen).toBe(RM(2784 - 450))
    await acceptTransfers(db, personId, [ids[1]!], { what: 'none' })
    expect((await sources()).find(s => s.name === CONTOSO)?.sen).toBe(RM(2784 - 450 - 464))
    // Accepting the group again leaves what the person chose for these two as it is.
    await acceptTransfers(db, personId, ids)
    expect((await sources()).find(s => s.name === CONTOSO)?.sen).toBe(RM(2784 - 450 - 464))
    expect(await count(incomeEvents)).toBe(6 - 1)
  })

  it('counts each payment in the year it was credited: 31 December and 1 January are a year apart', async () => {
    const last = await received(CONTOSO, '2025-12-31', 400, 'DEC')
    const first = await received(CONTOSO, '2026-01-01', 500, 'JAN')
    await answerPayer(db, personId, 'contoso', CONTOSO, sideWork)
    await acceptTransfers(db, personId, [last, first])
    expect((await sources(2025))[0]).toMatchObject({ sen: RM(400), startDate: '2025-12-31' })
    expect((await sources(2026))[0]).toMatchObject({ sen: RM(500) })
    expect((await groups(2025))[0]?.transfers.map(t => t.documentId)).toEqual([last])
    expect((await groups(2026))[0]?.transfers.map(t => t.documentId)).toEqual([first])
  })

  it('counts a notice kept twice once: the email and the same advice added by hand', async () => {
    const emailed = await received(CONTOSO, '2026-11-26', 464, 'INV-6')
    const uploaded = await received(CONTOSO, '2026-11-26', 464, 'INV-6')
    const noReference = await received(null, '2026-11-26', 464)
    await answerPayer(db, personId, 'contoso', CONTOSO, sideWork)
    const done = await acceptTransfers(db, personId, [emailed, uploaded])
    expect(done.accepted.map(a => a.documentId)).toHaveLength(1)
    expect(done.left).toEqual([{ documentId: expect.any(String), reason: 'copy' }])
    expect((await sources())[0]?.sen).toBe(RM(464))
    // The copy that names nobody is not counted beside it either, whatever is chosen for it.
    expect((await acceptTransfers(db, personId, [noReference], { what: 'side', sourceId: done.made[0] })).left).toEqual([{ documentId: noReference, reason: 'copy' }])
    expect((await sources())[0]?.sen).toBe(RM(464))
    expect(await count(incomeEvents)).toBe(1)
  })

  it('counts two payments of the same amount in one week when their references differ', async () => {
    const ids = [await received(CONTOSO, '2026-11-24', 464, 'WEEK-47'), await received(CONTOSO, '2026-11-26', 464, 'WEEK-48')]
    await answerPayer(db, personId, 'contoso', CONTOSO, sideWork)
    expect((await acceptTransfers(db, personId, ids)).left).toEqual([])
    expect((await sources())[0]?.sen).toBe(RM(928))
  })

  it('never counts what the person called not income', async () => {
    const refund = await received('Northwind Store', '2026-10-02', 89.9, 'REFUND')
    await answerPayer(db, personId, 'northwind store', 'Northwind Store', { what: 'none' })
    const done = await acceptTransfers(db, personId, [refund])
    expect(done.accepted).toEqual([{ documentId: refund, what: 'none', sourceId: null }])
    expect(await sources()).toEqual([])
    expect(await count(incomeSources)).toBe(0)
    expect(await count(incomeEvents)).toBe(0)
    expect((await groups())[0]).toMatchObject({ waiting: [], answer: { what: 'none' } })
    expect((await yearView(db, personId, 2026, TODAY)).confirmed.incomeSen).toBe(0)
  })

  it('attaches pay from a job as proof and adds nothing to the pay', async () => {
    const job = await addSource(db, { personId, kind: 'job', name: 'Tailspin Toys', startDate: '2026-01-01', monthlySen: RM(3000) })
    const before = (await sources())[0]?.sen
    const ids = [await received('Tailspin Toys Sdn Bhd', '2026-10-28', 2640, 'SALARY OCT'), await received('Tailspin Toys Sdn Bhd', '2026-11-27', 2640, 'SALARY NOV')]
    await answerPayer(db, personId, 'tailspin toys', 'Tailspin Toys Sdn Bhd', { what: 'job', sourceId: job.id })
    const done = await acceptTransfers(db, personId, ids)
    expect(done.accepted.map(a => a.what)).toEqual(['job', 'job'])
    const [source, ...more] = await sources()
    expect(more).toEqual([])
    expect(source?.sen).toBe(before)
    expect(await count(incomeEvents)).toBe(1)
    expect((await db.select().from(documentLinks)).map(l => l.sourceId)).toEqual([job.id, job.id])
    // With the EA form entered the pay is the form's, and the proof still adds nothing.
    await setSourceYear(db, job.id, 2026, { totalSen: RM(36000) })
    expect((await sources())[0]).toMatchObject({ sen: RM(36000), basis: 'ea' })
    await undoTransfers(db, personId, ids)
    expect(await db.select().from(documentLinks)).toEqual([])
    expect((await sources())[0]?.sen).toBe(RM(36000))
  })

  it('asks when the payer or the amount could not be read, and guesses nothing', async () => {
    const nobody = await received(null, '2026-11-26', 464)
    const unread = await received(CONTOSO, '2026-11-27', null)
    await answerPayer(db, personId, 'contoso', CONTOSO, sideWork)
    expect((await acceptTransfers(db, personId, [nobody, unread])).left).toEqual([{ documentId: nobody, reason: 'noAnswer' }, { documentId: unread, reason: 'unread' }])
    expect(await sources()).toEqual([])
    await expect(answerPayer(db, personId, '', 'Nobody', sideWork)).rejects.toThrow()
    // The person can still say what one of them is.
    const done = await acceptTransfers(db, personId, [nobody], { what: 'side', name: 'Odd jobs', isRegular: false })
    expect(done.accepted).toHaveLength(1)
    expect((await sources())[0]).toMatchObject({ name: 'Odd jobs', isRegular: false, sen: RM(464) })
  })

  it('forgets a payer when asked, and when the income it pointed at is removed', async () => {
    const ids = await sixFromContoso()
    await answerPayer(db, personId, 'contoso', CONTOSO, sideWork)
    const { made } = await acceptTransfers(db, personId, ids)
    await db.delete(incomeSources).where(eq(incomeSources.id, made[0]!))
    expect(await db.select().from(payerAnswers)).toEqual([])
    // Their payments went with the income, so they wait again and nothing is counted.
    expect((await groups())[0]).toMatchObject({ answer: null })
    expect((await groups())[0]?.waiting).toHaveLength(6)
    await answerPayer(db, personId, 'contoso', CONTOSO, { what: 'none' })
    await forgetPayer(db, personId, 'contoso')
    expect((await groups())[0]?.answer).toBeNull()
  })

  it('adds nothing to an income that was removed: the next transfer starts side work again under the payer', async () => {
    const [first] = await sixFromContoso()
    await answerPayer(db, personId, 'contoso', CONTOSO, sideWork)
    const { made } = await acceptTransfers(db, personId, [first!])
    await removeSource(db, made[0]!)
    const later = await received(CONTOSO, '2026-12-24', 464, 'INV-7')
    await expect(acceptTransfers(db, personId, [later], { what: 'side', sourceId: made[0]! })).rejects.toMatchObject({ statusCode: 404 })
    const again = await acceptTransfers(db, personId, [later])
    expect(again.made).toHaveLength(1)
    expect(again.made[0]).not.toBe(made[0])
    expect((await sources()).map(s => [s.name, s.sen])).toEqual([[CONTOSO, 464_00]])
  })

  it('refuses an income of the wrong kind, or somebody else\'s', async () => {
    const job = await addSource(db, { personId, kind: 'job', name: 'Tailspin Toys', startDate: '2026-01-01', monthlySen: RM(3000) })
    const other = (await addTaxpayer(db, { name: 'Bala', birthDate: '1988-01-01', gender: 'male' })).id
    const theirs = await addSource(db, { personId: other, kind: 'side', name: 'Theirs', startDate: '2026-01-01' })
    await expect(answerPayer(db, personId, 'contoso', CONTOSO, { what: 'side', sourceId: job.id })).rejects.toThrow()
    await expect(answerPayer(db, personId, 'contoso', CONTOSO, { what: 'side', sourceId: theirs.id })).rejects.toThrow()
    await expect(answerPayer(db, personId, 'contoso', CONTOSO, { what: 'job' })).rejects.toThrow()
  })

  it('takes the payments back when the emails they were kept from are put back on the list', async () => {
    const ids = await sixFromContoso()
    await answerPayer(db, personId, 'contoso', CONTOSO, sideWork)
    await acceptTransfers(db, personId, ids)
    await db.transaction(tx => takeBackDocuments(tx, ids.slice(0, 2)))
    expect((await sources())[0]?.sen).toBe(RM(2784 - 450 - 464))
    expect(await count(incomeEvents)).toBe(4)
  })
})

async function count(table: typeof incomeSources | typeof incomeEvents): Promise<number> {
  return (await db.select().from(table)).length
}
