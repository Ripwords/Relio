import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { periodText } from '../app/utils/income'
import type { Db } from '../db/client'
import { filings, incomeSources } from '../db/schema'
import { exportYear } from '../server/services/export'
import { fileYear } from '../server/services/filing'
import { addEvent, addSource, removeEvent, setSourceYear, updateEvent, updateSource, type NewSource } from '../server/services/income'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { yearView, yearsFor } from '../server/services/year'
import type { IncomeEntry } from '../shared/chat'
import { payPeriods } from '../shared/pay'
import { RM, emptyTables, testDb } from './db'

const TODAY = '2026-12-25'
let db: Db
let personId: string
beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  personId = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  await savePersonYear(db, personId, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
})

const add = (input: Omit<NewSource, 'personId'>) => addSource(db, { personId, ...input })
const paid = (date: string, amount: number, label: string | null = null): IncomeEntry => ({ kind: 'paid', date, amountSen: RM(amount), label })
const cost = (date: string, amount: number, label: string | null = null): IncomeEntry => ({ ...paid(date, amount, label), kind: 'cost' })
const sourcesOf = async (year = 2026) => (await yearView(db, personId, year, TODAY)).sources
const only = async (year = 2026) => {
  const [source, ...rest] = await sourcesOf(year)
  if (!source || rest.length) throw new Error('expected one source')
  return source
}
const count = async (): Promise<number> => (await db.select().from(incomeSources)).length

describe('a job entered in one go', () => {
  it('counts a promotion part way through a month by the day, with bonuses', async () => {
    await add({
      kind: 'job', name: 'Acme', startDate: '2026-01-01',
      pay: [{ from: '2026-06-16', monthlySen: RM(6000) }, { from: '2026-01-01', monthlySen: RM(3000) }],
      bonuses: [{ date: '2026-12-15', amountSen: RM(1000) }],
    })
    const job = await only()
    // 5 months at 3,000, half of June at each, 6 months at 6,000, and the bonus.
    expect(job.sen).toBe(RM(15_000 + 1500 + 3000 + 36_000 + 1000))
    expect(job.pay.map(p => [p.from, p.monthlySen])).toEqual([['2026-01-01', RM(3000)], ['2026-06-16', RM(6000)]])
    expect(job.events.map(e => e.kind)).toEqual(['rate', 'rate', 'bonus'])
  })

  it('adds up a promotion, a second job, gigs and freelance work', async () => {
    await add({ kind: 'job', name: 'Acme', startDate: '2026-01-01', pay: [{ from: '2026-01-01', monthlySen: RM(5500) }, { from: '2026-07-01', monthlySen: RM(6500) }] })
    await add({ kind: 'job', name: 'Weekends', startDate: '2026-11-01', monthlySen: RM(500) })
    await add({ kind: 'side', name: 'Freelance design', isRegular: true, isBusiness: true, entries: [paid('2026-03-12', 2000, 'Logo'), cost('2026-03-20', 150, 'Fonts')] })
    await add({ kind: 'side', name: 'Tuition', isRegular: true, isBusiness: true, total: { year: 2026, totalSen: RM(900) } })
    const view = await yearView(db, personId, 2026, TODAY)
    expect(view.confirmed.incomeSen).toBe(RM(72_000 + 1000 + 1850 + 900))
    expect(view.form).toBe('B')
  })

  it('keeps the pay a year began with in view', async () => {
    await add({ kind: 'job', name: 'Acme', startDate: '2024-03-01', pay: [{ from: '2024-03-01', monthlySen: RM(4000) }, { from: '2026-07-01', monthlySen: RM(5000) }] })
    expect((await only()).pay).toHaveLength(2)
    expect((await only()).events).toHaveLength(1)
  })

  it('takes EA figures at the same time', async () => {
    await add({ kind: 'job', name: 'Acme', startDate: '2026-01-01', figures: { year: 2026, totalSen: RM(70_000), pcbSen: RM(2000) } })
    expect(await only()).toMatchObject({ sen: RM(70_000), basis: 'ea', figures: { pcbSen: RM(2000), epfSen: null } })
  })

  it('saves nothing when one line is refused', async () => {
    const job = { kind: 'job', name: 'Acme', startDate: '2026-02-01', endDate: '2026-08-31' } as const
    await expect(add({ ...job, pay: [{ from: '2026-01-01', monthlySen: 1 }] })).rejects.toThrow('before this job started')
    await expect(add({ ...job, pay: [{ from: '2026-09-01', monthlySen: 1 }] })).rejects.toThrow('after this job ended')
    await expect(add({ ...job, pay: [{ from: '2026-03-01', monthlySen: 1 }, { from: '2026-03-01', monthlySen: 2 }] })).rejects.toThrow('same date')
    await expect(add({ ...job, bonuses: [{ date: '2026-01-31', amountSen: 1 }] })).rejects.toThrow('before this job started')
    await expect(add({ ...job, entries: [paid('2026-03-01', 1)] })).rejects.toThrow()
    await expect(add({ kind: 'side', name: 'Gig', startDate: '2026-01-01', bonuses: [{ date: '2026-03-01', amountSen: 1 }] })).rejects.toThrow()
    await expect(add({ kind: 'job', name: 'Acme' })).rejects.toThrow('start')
    expect(await count()).toBe(0)
  })
})

describe('payments and costs', () => {
  it('takes costs off payments, and starts at the first entry', async () => {
    await add({ kind: 'side', name: 'Design', isRegular: true, isBusiness: true, entries: [paid('2026-05-02', 2000, ' Logo '), cost('2026-03-20', 150)] })
    const side = await only()
    expect(side).toMatchObject({ sen: RM(1850), entriesSen: RM(1850), basis: 'entries', startDate: '2026-03-20' })
    expect(side.events.map(e => [e.kind, e.label])).toEqual([['cost', null], ['paid', 'Logo']])
  })

  it('counts costs above income as zero and says so', async () => {
    await add({ kind: 'side', name: 'Design', isRegular: true, isBusiness: true, entries: [paid('2026-05-02', 100), cost('2026-05-03', 400)] })
    expect(await only()).toMatchObject({ sen: 0, entriesSen: RM(-300), basis: 'entries' })
    expect((await yearView(db, personId, 2026, TODAY)).confirmed.incomeSen).toBe(0)
  })

  it('lets a typed total win until it is cleared', async () => {
    const { id } = await add({ kind: 'side', name: 'Design', isRegular: true, isBusiness: true, entries: [paid('2026-05-02', 100)], total: { year: 2026, totalSen: RM(700) } })
    expect(await only()).toMatchObject({ sen: RM(700), entriesSen: RM(100), basis: 'entered' })
    await setSourceYear(db, id, 2026, { totalSen: null })
    expect(await only()).toMatchObject({ sen: RM(100), basis: 'entries' })
  })

  it('leaves a yearly total without entries as it was', async () => {
    await add({ kind: 'other', name: 'Rent', startDate: '2026-01-01', year: 2026, totalSen: RM(500) })
    expect(await only()).toMatchObject({ sen: RM(500), entriesSen: null, basis: 'entered' })
  })

  it('puts each entry in the year of its own date', async () => {
    await add({ kind: 'side', name: 'Design', isRegular: true, isBusiness: true, endDate: '2026-12-31', entries: [paid('2025-12-31', 100), paid('2026-01-01', 200), paid('2027-01-05', 400)] })
    expect(await Promise.all([2025, 2026, 2027].map(async y => (await only(y)).sen))).toEqual([RM(100), RM(200), RM(400)])
    expect(await yearsFor(db, personId, TODAY)).toEqual([2027, 2026, 2025, 2024, 2023])
  })

  it('lets an earlier year with rules be opened before anything is in it, but no year to come', async () => {
    expect(await yearsFor(db, personId, TODAY)).toEqual([2026, 2025, 2024, 2023])
    expect((await yearView(db, personId, 2023, TODAY)).next).toEqual({ kind: 'addIncome' })
  })

  it('shows a one-off only in the years it was paid', async () => {
    const { id } = await add({ kind: 'side', name: 'Wedding shoot', startDate: '2025-11-01', isRegular: false })
    expect((await only(2025)).basis).toBe('unknown')
    expect(await sourcesOf()).toEqual([])
    await addEvent(db, id, paid('2026-01-10', 800))
    expect(await sourcesOf(2025)).toEqual([])
    expect((await only()).sen).toBe(RM(800))
    expect((await yearView(db, personId, 2026, TODAY)).form).toBe('BE')
  })

  it('moves the start for an earlier entry, and back when its date is put right', async () => {
    const { id } = await add({ kind: 'side', name: 'Design', isRegular: true, isBusiness: true, entries: [paid('2026-05-02', 100)] })
    await addEvent(db, id, paid('2023-04-01', 50))
    expect((await only()).startDate).toBe('2023-04-01')
    const [typo] = (await only(2023)).events
    await updateEvent(db, typo?.id ?? '', { date: '2026-04-01', amountSen: RM(60), label: 'Poster' })
    expect(await only()).toMatchObject({ startDate: '2026-04-01', sen: RM(160) })
    expect(await sourcesOf(2023)).toEqual([])
    await removeEvent(db, typo?.id ?? '')
    expect(await only()).toMatchObject({ startDate: '2026-05-02', sen: RM(100) })
  })

  it('keeps the start on or before the last day when a late payment is all that is left', async () => {
    const { id } = await add({ kind: 'side', name: 'Design', isRegular: true, isBusiness: true, endDate: '2026-03-31', entries: [paid('2026-03-01', 100), paid('2026-05-01', 200)] })
    const [first] = (await only()).events
    await removeEvent(db, first?.id ?? '')
    expect(await only()).toMatchObject({ id, startDate: '2026-03-31', sen: RM(200) })
  })

  it('starts on 1 January when only a total, or nothing yet, is known', async () => {
    await add({ kind: 'side', name: 'Tuition', isRegular: true, isBusiness: true, total: { year: 2026, totalSen: RM(900) } })
    expect((await only()).startDate).toBe('2026-01-01')
    await add({ kind: 'side', name: 'Gig', isRegular: true, isBusiness: true, year: 2025 })
    expect((await only(2025)).startDate).toBe('2025-01-01')
  })

  it('refuses a date in a year without rules', async () => {
    const { id } = await add({ kind: 'side', name: 'Design', isRegular: true, isBusiness: true, entries: [paid('2026-05-02', 100)] })
    await expect(addEvent(db, id, paid('2006-05-02', 100))).rejects.toThrow('2006')
    expect((await only()).startDate).toBe('2026-05-02')
  })

  it('refuses a start after the first payment', async () => {
    const { id } = await add({ kind: 'side', name: 'Design', isRegular: true, isBusiness: true, entries: [paid('2026-05-02', 100)] })
    await expect(updateSource(db, id, { startDate: '2026-06-01' })).rejects.toThrow('payment')
    await updateSource(db, id, { startDate: '2026-02-01' })
    expect((await only()).startDate).toBe('2026-02-01')
  })
})

describe('typing a year\u2019s figures', () => {
  it('holds the job and writes the figures in one transaction, so nothing that checks the job can slip in between', async () => {
    const { id } = await add({ kind: 'job', name: 'Acme', startDate: '2026-01-01', monthlySen: RM(7000) })
    await setSourceYear(db, id, 2026, { pcbSen: RM(100) })
    const spies = [vi.spyOn(db, 'transaction'), vi.spyOn(db, 'select'), vi.spyOn(db, 'insert')] as const
    try {
      await setSourceYear(db, id, 2026, { pcbSen: RM(3000) })
      // A lock taken straight on the database is given up before the write. Both go through the transaction instead.
      expect(spies.map(spy => spy.mock.calls.length)).toEqual([1, 0, 0])
    }
    finally { for (const spy of spies) spy.mockRestore() }
    expect((await yearView(db, personId, 2026, TODAY)).sources[0]?.figures.pcbSen).toBe(RM(3000))
    // Inside a transaction that is already open it joins that one, and a job that is gone writes nothing.
    await db.transaction(tx => setSourceYear(tx, id, 2026, { epfSen: RM(770) }))
    expect((await yearView(db, personId, 2026, TODAY)).sources[0]?.figures).toMatchObject({ pcbSen: RM(3000), epfSen: RM(770) })
    await expect(setSourceYear(db, '00000000-0000-4000-8000-000000000000', 2026, { pcbSen: 1 })).rejects.toMatchObject({ statusCode: 404 })
  })
})

describe('changing one line', () => {
  it('keeps each sort of line on its own sort of income', async () => {
    const job = await add({ kind: 'job', name: 'Acme', startDate: '2026-01-01', monthlySen: RM(1000) })
    const side = await add({ kind: 'side', name: 'Design', startDate: '2026-01-01' })
    for (const kind of ['paid', 'cost'] as const) await expect(addEvent(db, job.id, { kind, date: '2026-02-01', amountSen: 1 })).rejects.toThrow()
    for (const kind of ['rate', 'bonus'] as const) await expect(addEvent(db, side.id, { kind, date: '2026-02-01', amountSen: 1 })).rejects.toThrow()
  })

  it('corrects pay and bonuses under the same rules as adding them', async () => {
    await add({
      kind: 'job', name: 'Acme', startDate: '2026-01-01', endDate: '2026-10-31',
      pay: [{ from: '2026-01-01', monthlySen: RM(1000) }, { from: '2026-07-01', monthlySen: RM(2000) }], bonuses: [{ date: '2026-08-01', amountSen: RM(10) }],
    })
    const [first, second, bonus] = (await only()).events
    if (!first || !second || !bonus) throw new Error('missing lines')
    await updateEvent(db, second.id, { date: '2026-08-01', amountSen: RM(3000) })
    await updateEvent(db, bonus.id, { date: '2026-12-01', amountSen: RM(20) })
    expect((await only()).sen).toBe(RM(7000 + 9000 + 20))
    await expect(updateEvent(db, second.id, { date: '2026-01-01', amountSen: 1 })).rejects.toThrow('same date')
    await expect(updateEvent(db, second.id, { date: '2026-11-01', amountSen: 1 })).rejects.toThrow('after')
    await expect(updateEvent(db, bonus.id, { date: '2025-12-01', amountSen: 1 })).rejects.toThrow('before')
    await removeEvent(db, bonus.id)
    await expect(updateEvent(db, bonus.id, { date: '2026-12-01', amountSen: 1 })).rejects.toThrow('no longer exists')
  })
})

describe('after filing', () => {
  it('keeps the filed figures and says when an entry changed them', async () => {
    const { id } = await add({ kind: 'side', name: 'Design', isRegular: true, isBusiness: true, entries: [paid('2026-05-02', 50_000)] })
    await fileYear(db, { personId, year: 2026, filedOn: '2027-03-01', type: 'separate' }, '2027-03-02')
    const before = await db.select().from(filings)
    expect(before[0]?.snapshot.sources).toEqual([{ name: 'Design', kind: 'side', sen: RM(50_000), basis: 'entries' }])
    await addEvent(db, id, paid('2026-06-02', 5000))
    expect(await db.select().from(filings)).toEqual(before)
    expect((await yearView(db, personId, 2026, '2027-03-02')).filed?.changed).toBe(true)
  })

  it('lists pay, payments and costs in the download', async () => {
    await add({ kind: 'job', name: 'Acme', startDate: '2025-01-01', pay: [{ from: '2025-01-01', monthlySen: RM(5500) }, { from: '2026-07-01', monthlySen: RM(6500) }] })
    await add({ kind: 'side', name: 'Design', isRegular: true, isBusiness: true, entries: [paid('2026-05-02', 2000, '=Logo'), cost('2026-05-03', 150), paid('2025-05-03', 99)] })
    const dir = await mkdtemp(join(tmpdir(), 'relio-test-'))
    const chunks: Uint8Array[] = []
    for await (const chunk of exportYear(db, { dir, key: 'k'.repeat(32), backupRunningFile: join(dir, 'running') }, personId, 2026, TODAY)) chunks.push(chunk)
    await rm(dir, { recursive: true, force: true })
    const lines = strFromU8(unzipSync(Buffer.concat(chunks))['income.csv'] ?? new Uint8Array()).replace('\uFEFF', '').trim().split('\r\n')
    expect(lines).toEqual([
      'Income,Type,Date,For,Amount (RM)',
      'Acme,Monthly pay from,2025-01-01,,5500.00',
      'Acme,Monthly pay from,2026-07-01,,6500.00',
      'Acme,Total for 2026,,,72000.00',
      `Design,Payment,2026-05-02,"'=Logo",2000.00`,
      'Design,Cost,2026-05-03,,150.00',
      'Design,Total for 2026,,,1850.00',
    ])
  })
})

describe('pay in words', () => {
  const lines = [{ from: '2026-07-01' }, { from: '2026-01-01' }]
  const words = (start: string, end: string | null, list = lines) => payPeriods(list, start, end).map(p => periodText(p.from, p.to, 2026))
  it('says when each line applies', () => {
    expect(words('2026-01-01', null)).toEqual(['1 Jan to 30 Jun', 'from 1 Jul'])
    expect(words('2024-03-15', '2026-10-31')).toEqual(['15 Mar 2024 to 30 Jun', '1 Jul to 31 Oct'])
  })
  it('leaves out pay that never applied', () => {
    expect(words('2026-01-01', '2026-04-10')).toEqual(['1 Jan to 10 Apr'])
    expect(words('2026-08-01', null)).toEqual(['from 1 Aug'])
  })
})
