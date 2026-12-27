import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asc, eq } from 'drizzle-orm'
import { strFromU8, unzipSync } from 'fflate'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { chats, documentLinks, documentPay, documents, incomeEvents, incomeSources, sourceYears } from '../db/schema'
import { documentsIn, linkToSource } from '../server/services/documents'
import { exportYear } from '../server/services/export'
import {
  addEvent, addSource, purgeRemovedSources, removeEvent, removeSource, removedSources, restoreSource, setSourceYear, updateSource,
} from '../server/services/income'
import { suggestIncome } from '../server/services/income-suggestions'
import { payslipJobOffers } from '../server/services/payslip-jobs'
import { payslipMonths } from '../server/services/payslips'
import { addTaxpayer, removePerson, savePersonYear } from '../server/services/people'
import { taxByYear, yearView, yearsFor } from '../server/services/year'
import { checkYear } from '../server/services/year-checks'
import { RM, emptyTables, testDb } from './db'

const TODAY = '2027-01-10'
const NOW = new Date('2027-01-10T04:00:00Z')
const DAY = 86_400_000
let db: Db
let personId: string
beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  personId = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  await savePersonYear(db, personId, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
})

let n = 0
/** A payslip for one month of 2026, attached to a job. */
async function slip(month: string, sourceId: string): Promise<string> {
  const [row] = await db.insert(documents).values({
    personId, year: 2026, sha256: `undo-${n++}`, mime: 'application/pdf', sizeBytes: 1, fileName: 'Payslip.pdf', kind: 'income',
  }).returning({ id: documents.id })
  if (!row) throw new Error('no document')
  await db.insert(documentPay).values({ documentId: row.id, form: 'payslip', period: `2026-${month}`, year: 2026, employer: 'Acme Sdn Bhd', grossSen: RM(7000), pcbSen: RM(300), epfSen: RM(770), socsoSen: RM(40) })
  await db.insert(documentLinks).values({ documentId: row.id, sourceId })
  return row.id
}

/** A job with two pay lines, a bonus, EA figures and three payslips, beside freelance work with payments, a cost and a typed total. */
async function household() {
  const acme = (await addSource(db, {
    personId, kind: 'job', name: 'Acme', startDate: '2025-03-01',
    pay: [{ from: '2025-03-01', monthlySen: RM(6000) }, { from: '2026-07-01', monthlySen: RM(7000) }],
    bonuses: [{ date: '2026-12-15', amountSen: RM(2500) }],
  })).id
  await setSourceYear(db, acme, 2025, { totalSen: RM(61_234.56), pcbSen: RM(2100), epfSen: RM(6600), socsoSen: RM(300) })
  for (const month of ['01', '02', '03']) await slip(month, acme)
  const design = (await addSource(db, {
    personId, kind: 'side', name: 'Design', isRegular: true,
    entries: [{ kind: 'paid', date: '2026-05-02', amountSen: RM(2000), label: 'Logo' }, { kind: 'cost', date: '2026-05-03', amountSen: RM(150), label: null }],
  })).id
  await setSourceYear(db, design, 2025, { totalSen: RM(900) })
  return { acme, design }
}

/** Every stored row an income is made of, in a fixed order. */
const stored = async () => ({
  sources: await db.select().from(incomeSources).orderBy(asc(incomeSources.id)),
  events: await db.select().from(incomeEvents).orderBy(asc(incomeEvents.id)),
  years: await db.select().from(sourceYears).orderBy(asc(sourceYears.sourceId), asc(sourceYears.year)),
  links: await db.select().from(documentLinks).orderBy(asc(documentLinks.id)),
})
/** What the app works out from it, for both years it touches. */
const workedOut = async () => JSON.stringify({
  y2025: await yearView(db, personId, 2025, TODAY),
  y2026: await yearView(db, personId, 2026, TODAY),
  slips: await payslipMonths(db, personId, 2026, TODAY),
  tax: await taxByYear(db, personId, TODAY),
  years: await yearsFor(db, personId, TODAY),
  records: (await documentsIn(db, personId, 2026)).map(d => [d.id, d.sources]),
})
async function incomeCsv(year: number): Promise<string[]> {
  const dir = await mkdtemp(join(tmpdir(), 'relio-undo-'))
  const chunks: Uint8Array[] = []
  for await (const chunk of exportYear(db, { dir, key: 'k'.repeat(32), backupRunningFile: join(dir, 'running') }, personId, year, TODAY)) chunks.push(chunk)
  await rm(dir, { recursive: true, force: true })
  return strFromU8(unzipSync(Buffer.concat(chunks))['income.csv'] ?? new Uint8Array()).replace('\uFEFF', '').trim().split('\r\n')
}

describe('an income that was removed', () => {
  it('counts for nothing, in any year, anywhere', async () => {
    const { acme, design } = await household()
    const before = await yearView(db, personId, 2026, TODAY)
    expect(before.sources.map(s => s.name)).toEqual(['Acme', 'Design'])
    await removeSource(db, acme, NOW)

    for (const year of [2025, 2026]) {
      const view = await yearView(db, personId, year, TODAY)
      expect(view.sources.map(s => s.name)).toEqual(['Design'])
      expect(view.payslips).toEqual([])
      expect(JSON.stringify(view)).not.toContain(acme)
    }
    const view = await yearView(db, personId, 2026, TODAY)
    expect(view.confirmed.incomeSen).toBe(RM(1850))
    expect(view.confirmed.incomeSen).toBe(before.confirmed.incomeSen - before.sources[0]!.sen)
    expect(await payslipMonths(db, personId, 2026, TODAY)).toEqual([])
    expect((await documentsIn(db, personId, 2026)).flatMap(d => d.sources)).toEqual([])
    // The checks say nothing of the job, nor of its payslips as payslips of a job to add.
    expect(JSON.stringify(await checkYear(db, personId, 2026, { today: TODAY }))).not.toContain('Acme')

    await removeSource(db, design, NOW)
    for (const year of [2025, 2026]) expect((await yearView(db, personId, year, TODAY)).confirmed.incomeSen).toBe(0)
  })

  it('is left out of the export, and is in it again once put back', async () => {
    const acme = (await addSource(db, { personId, kind: 'job', name: 'Acme', startDate: '2026-01-01', monthlySen: RM(5000) })).id
    await addSource(db, { personId, kind: 'other', name: 'Rent', total: { year: 2026, totalSen: RM(12_000) } })
    const full = await incomeCsv(2026)
    expect(full).toEqual(['Income,Type,Date,For,Amount (RM)', 'Acme,Monthly pay from,2026-01-01,,5000.00', 'Acme,Total for 2026,,,60000.00', 'Rent,Total for 2026,,,12000.00'])
    await removeSource(db, acme, NOW)
    expect(await incomeCsv(2026)).toEqual(['Income,Type,Date,For,Amount (RM)', 'Rent,Total for 2026,,,12000.00'])
    await restoreSource(db, acme)
    expect(await incomeCsv(2026)).toEqual(full)
  })

  it('lists two incomes added in the same instant by name, never by their random IDs', async () => {
    const createdAt = new Date('2026-03-01T00:00:00.000Z')
    const [later, earlier] = ['ffffffff-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002']
    // The ID that sorts first belongs to the name that sorts last: an order by ID would list Rent first.
    await db.insert(incomeSources).values([
      { id: earlier, personId, kind: 'other', name: 'Rent', startDate: '2026-01-01', createdAt },
      { id: later, personId, kind: 'job', name: 'Acme', startDate: '2026-01-01', createdAt },
    ])
    await db.insert(sourceYears).values({ sourceId: earlier, year: 2026, totalSen: RM(12_000) })
    await db.insert(incomeEvents).values({ sourceId: later, kind: 'rate', date: '2026-01-01', amountSen: RM(5000) })
    expect((await yearView(db, personId, 2026, TODAY)).sources.map(s => s.name)).toEqual(['Acme', 'Rent'])
    expect(await incomeCsv(2026)).toEqual(['Income,Type,Date,For,Amount (RM)', 'Acme,Monthly pay from,2026-01-01,,5000.00', 'Acme,Total for 2026,,,60000.00', 'Rent,Total for 2026,,,12000.00'])
    // One added earlier still comes first, whatever it is called.
    await db.insert(incomeSources).values({ personId, kind: 'job', name: 'Zenith', startDate: '2026-01-01', createdAt: new Date('2026-02-01T00:00:00.000Z') })
    expect((await payslipMonths(db, personId, 2026, TODAY)).map(j => j.sourceId).length).toBe(2)
    expect((await yearView(db, personId, 2026, TODAY)).sources.map(s => s.name)).toEqual(['Zenith', 'Acme', 'Rent'])
  })

  it('keeps the payslips attached to it: they count for no other job and are not offered as a new one, until it is deleted for good', async () => {
    // Named in the order they are added, so the two are listed the same way even when both are added in one instant.
    const copy = (await addSource(db, { personId, kind: 'job', name: 'Acme', startDate: '2026-01-01', monthlySen: RM(7000) })).id
    const kept = (await addSource(db, { personId, kind: 'job', name: 'Acme again', startDate: '2026-01-01', monthlySen: RM(7000) })).id
    await slip('01', copy)
    const found = async () => (await payslipMonths(db, personId, 2026, TODAY)).map(j => [j.sourceId, j.found])
    expect(await found()).toEqual([[copy, 1], [kept, 0]])
    await removeSource(db, copy, new Date(NOW.getTime() - 31 * DAY))
    expect(await found()).toEqual([[kept, 0]])
    await removeSource(db, kept, NOW)
    expect(await found()).toEqual([])
    expect(await payslipJobOffers(db, personId)).toEqual([])
    await restoreSource(db, kept)
    await restoreSource(db, copy)
    expect(await found()).toEqual([[copy, 1], [kept, 0]])
    // Deleted for good, its payslip is free: it counts for the one job held that month.
    await removeSource(db, copy, new Date(NOW.getTime() - 31 * DAY))
    await purgeRemovedSources(db, NOW)
    expect(await found()).toEqual([[kept, 1]])
  })

  it('cannot be changed, added to or used as proof while it is removed', async () => {
    const { acme, design } = await household()
    const [paid] = await db.select().from(incomeEvents).where(eq(incomeEvents.sourceId, design))
    const [doc] = await db.select({ id: documents.id }).from(documents)
    await removeSource(db, acme, NOW)
    await removeSource(db, design, NOW)
    const was = await stored()
    const gone = { statusCode: 404 }
    await expect(updateSource(db, acme, { name: 'Other' })).rejects.toMatchObject(gone)
    await expect(addEvent(db, acme, { kind: 'bonus', date: '2026-11-01', amountSen: RM(1) })).rejects.toMatchObject(gone)
    await expect(setSourceYear(db, acme, 2026, { totalSen: RM(1) })).rejects.toMatchObject(gone)
    await expect(removeEvent(db, paid!.id)).rejects.toMatchObject(gone)
    await expect(linkToSource(db, doc!.id, acme)).rejects.toMatchObject(gone)
    await db.insert(chats).values({ id: '00000000-0000-4000-8000-000000000001', personId, title: 'x' })
    await expect(suggestIncome(db, 'k'.repeat(32), { personId, chatId: '00000000-0000-4000-8000-000000000001' }, { kind: 'end', sourceId: acme, date: '2026-12-31' }))
      .rejects.toMatchObject(gone)
    expect(await stored()).toEqual(was)
  })

  it('does not count as a record of the household', async () => {
    const other = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1991-05-01', gender: 'male' })).id
    const job = (await addSource(db, { personId: other, kind: 'job', name: 'Acme', startDate: '2026-01-01', monthlySen: RM(5000) })).id
    await expect(removePerson(db, other)).rejects.toThrow('records')
    await removeSource(db, job, NOW)
    await removePerson(db, other)
    expect(await db.select().from(incomeSources)).toEqual([])
    expect(await db.select().from(incomeEvents)).toEqual([])
  })
})

describe('putting a removed income back', () => {
  it('restores the same rows and the same figures, to the sen', async () => {
    const { acme, design } = await household()
    const rows = await stored()
    const figures = await workedOut()
    await removeSource(db, acme, NOW)
    await removeSource(db, design, NOW)
    expect(await workedOut()).not.toBe(figures)

    await restoreSource(db, design)
    await restoreSource(db, acme)
    expect(await stored()).toEqual(rows)
    expect(await workedOut()).toBe(figures)
    expect(rows.links).toHaveLength(3)
    expect(rows.events).toHaveLength(5)
    expect(rows.years).toHaveLength(2)
  })

  it('lists what was removed with the day it goes for good, newest first, and only for that person', async () => {
    const { acme, design } = await household()
    const other = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1991-05-01', gender: 'male' })).id
    const theirs = (await addSource(db, { personId: other, kind: 'job', name: 'Other', startDate: '2026-01-01', monthlySen: RM(1) })).id
    await removeSource(db, theirs, NOW)
    expect(await removedSources(db, personId)).toEqual([])
    await removeSource(db, acme, new Date(NOW.getTime() - 2 * DAY))
    await removeSource(db, design, NOW)
    // A second press does not start the 30 days again.
    await removeSource(db, acme, NOW)
    expect(await removedSources(db, personId)).toEqual([
      { id: design, kind: 'side', name: 'Design', removedOn: '2027-01-10', goesOn: '2027-02-09' },
      { id: acme, kind: 'job', name: 'Acme', removedOn: '2027-01-08', goesOn: '2027-02-07' },
    ])
    await restoreSource(db, acme)
    expect((await removedSources(db, personId)).map(s => s.name)).toEqual(['Design'])
    // Putting back what is not removed, twice or by a stale press, changes nothing. What never existed is not found.
    await restoreSource(db, acme)
    await expect(restoreSource(db, '00000000-0000-4000-8000-000000000009')).rejects.toMatchObject({ statusCode: 404 })
  })

  it('deletes it for good after 30 days, with everything it had, and nothing else', async () => {
    const { acme, design } = await household()
    const kept = (await addSource(db, { personId, kind: 'other', name: 'Rent', total: { year: 2026, totalSen: RM(12_000) } })).id
    await removeSource(db, acme, new Date(NOW.getTime() - 30 * DAY - 1000))
    await removeSource(db, design, new Date(NOW.getTime() - 30 * DAY + 60_000))
    expect(await purgeRemovedSources(db, NOW)).toBe(1)
    expect((await db.select().from(incomeSources).orderBy(asc(incomeSources.name))).map(s => s.name)).toEqual(['Design', 'Rent'])
    expect((await db.select().from(incomeEvents)).every(e => e.sourceId !== acme)).toBe(true)
    expect(await db.select().from(documentLinks)).toEqual([])
    expect((await db.select().from(sourceYears)).map(y => y.sourceId).sort()).toEqual([design, kept].sort())
    // The payslips themselves stay in Records.
    expect(await db.select().from(documents)).toHaveLength(3)
    await expect(restoreSource(db, acme)).rejects.toMatchObject({ statusCode: 404 })
    await restoreSource(db, design)
    expect((await yearView(db, personId, 2026, TODAY)).sources.map(s => s.name)).toEqual(['Rent', 'Design'])
  })
})

describe('one line of an income that was removed and put back', () => {
  it.each(['paid', 'cost', 'rate', 'bonus'] as const)('gives the same figures again: %s', async (kind) => {
    const { acme, design } = await household()
    const figures = await workedOut()
    const sourceId = kind === 'paid' || kind === 'cost' ? design : acme
    const line = (await db.select().from(incomeEvents).where(eq(incomeEvents.sourceId, sourceId)).orderBy(asc(incomeEvents.date))).find(e => e.kind === kind)!
    await removeEvent(db, line.id)
    expect(await workedOut()).not.toBe(figures)
    await addEvent(db, sourceId, { kind, date: line.date, amountSen: line.amountSen, label: line.label })
    // The line is new, so only its own ID differs.
    const again = (await db.select().from(incomeEvents).where(eq(incomeEvents.sourceId, sourceId))).find(e => e.kind === kind && e.date === line.date)!
    expect((await workedOut()).replaceAll(again.id, line.id)).toBe(figures)
    expect((await db.select().from(incomeSources).where(eq(incomeSources.id, sourceId)))[0]?.startDate).toBe(sourceId === acme ? '2025-03-01' : '2026-05-02')
  })
})
