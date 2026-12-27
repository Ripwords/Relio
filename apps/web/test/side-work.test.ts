import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import * as schema from '../db/schema'
import { fileYear } from '../server/services/filing'
import { addEvent, addSource, jobToSide, setSourceYear, sideToJob, updateSource, type NewSource } from '../server/services/income'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { answerPayer } from '../server/services/transfers'
import { checkYear } from '../server/services/year-checks'
import { formFor, yearView } from '../server/services/year'
import { figuresToFile } from '../app/utils/figures'
import { stepText } from '../app/utils/home'
import { formWords, sideFlags, sideWorkOf, type SideWork } from '../shared/side-work'
import { RM, emptyTables, testDb } from './db'

let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(() => emptyTables(db))

const TODAY = '2026-12-25'
async function person(): Promise<string> {
  const p = await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })
  await savePersonYear(db, p.id, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
  await addSource(db, { personId: p.id, kind: 'job', name: 'Contoso', startDate: '2026-01-01', monthlySen: RM(6000) })
  return p.id
}
const paid = (sen: number) => ({ kind: 'paid' as const, date: '2026-03-01', amountSen: sen, label: null })
const cost = (sen: number) => ({ kind: 'cost' as const, date: '2026-03-02', amountSen: sen, label: null })
const side = (personId: string, flags: Pick<NewSource, 'isRegular' | 'isBusiness'>, entries = [paid(RM(8000))], name = 'Deliveries') =>
  addSource(db, { personId, kind: 'side', name, startDate: '2026-01-01', ...flags, entries })
const look = (id: string) => yearView(db, id, 2026, TODAY)

describe('the three kinds of side work', () => {
  it('reads each kind from how it is kept, and nothing from work that was never asked about', () => {
    for (const work of ['oneOff', 'ongoing', 'business'] as SideWork[]) expect(sideWorkOf(sideFlags(work))).toBe(work)
    expect(sideWorkOf({ isRegular: null, isBusiness: null })).toBeNull()
    expect(sideWorkOf({ isRegular: true, isBusiness: null })).toBeNull()
  })

  it('files Form B only for work marked as a business', async () => {
    const id = await person()
    expect((await look(id)).form).toBe('BE')
    const oneOff = await side(id, sideFlags('oneOff'), undefined, 'Wedding shoot')
    const gig = await side(id, sideFlags('ongoing'))
    let view = await look(id)
    expect(view).toMatchObject({ form: 'BE', formBecause: null, formOpen: null, due: '2027-04-30' })
    expect(view.next.kind).not.toBe('regularMissing')
    expect(view.confirmed.incomeSen).toBe(RM(72_000 + 16_000))

    await updateSource(db, gig.id, sideFlags('business'))
    view = await look(id)
    expect(view).toMatchObject({ form: 'B', formBecause: { id: gig.id, name: 'Deliveries' }, formOpen: null, due: '2027-06-30' })
    expect(formWords(view)).toBe('Form B')

    await updateSource(db, gig.id, sideFlags('ongoing'))
    await updateSource(db, oneOff.id, sideFlags('business'))
    expect(await look(id)).toMatchObject({ form: 'B', formBecause: { name: 'Wedding shoot' } })
    expect(formFor((await look(id)).sources.filter(s => s.id !== oneOff.id))).toBe('BE')
  })

  it('leaves the form open, and never B, while ongoing work has no answer', async () => {
    const id = await person()
    const old = await side(id, { isRegular: true })
    expect(old).toMatchObject({ isRegular: true, isBusiness: null })
    const view = await look(id)
    expect(view).toMatchObject({ form: 'BE', formBecause: null, formOpen: { id: old.id, name: 'Deliveries' } })
    expect(view.next).toEqual({ kind: 'regularMissing', sourceId: old.id, name: 'Deliveries' })
    expect(formWords(view)).toBe('Form BE or Form B')
    expect(stepText({ key: 'due', date: view.due, days: 126 }, view)).toMatchObject({ label: 'Form BE or Form B due', note: 'This is the date for Form BE. Form B is due on 30 Jun.' })
    const finding = (await checkYear(db, id, 2026, { today: TODAY })).find(f => f.kind === 'sideWorkUnsorted')
    expect(finding).toMatchObject({ title: 'Side work: how it is paid not answered', detail: expect.stringContaining('a business on Form B, or other income on Form BE') })
    await expect(fileYear(db, { personId: id, year: 2026, filedOn: '2027-03-01', type: 'separate', detailsSame: true }, '2027-03-02', id)).rejects.toThrow(/how you are paid for Deliveries/)

    // A business in the same year settles nothing about the entry still open, but the form is then B.
    await side(id, sideFlags('business'), undefined, 'Shop')
    expect(await look(id)).toMatchObject({ form: 'B', formBecause: { name: 'Shop' }, formOpen: { name: 'Deliveries' } })
  })

  it('taxes ongoing work that is not a business exactly as a one-off and, with no costs, as a business', async () => {
    const id = await person()
    const gig = await side(id, sideFlags('ongoing'))
    const taxAs = async (work: SideWork) => {
      await updateSource(db, gig.id, sideFlags(work))
      const { confirmed, sources } = await look(id)
      return { taxSen: confirmed.taxSen, incomeSen: confirmed.incomeSen, lossSen: confirmed.lossSen, sen: sources.find(s => s.id === gig.id)?.sen }
    }
    const ongoing = await taxAs('ongoing')
    expect(ongoing.taxSen).toBeGreaterThan(0)
    expect(await taxAs('oneOff')).toEqual(ongoing)
    expect(await taxAs('business')).toEqual(ongoing)
  })

  it('counts a loss only for a business, keeps the costs, and restores every figure when the kind is switched back', async () => {
    const id = await person()
    const shop = await side(id, sideFlags('business'), [paid(RM(1000)), cost(RM(5000))])
    const figures = async () => {
      const view = await look(id)
      return { taxSen: view.confirmed.taxSen, lossSen: view.confirmed.lossSen, incomeSen: view.confirmed.incomeSen, form: view.form, events: view.sources.find(s => s.id === shop.id)?.events, file: figuresToFile(view) }
    }
    const asBusiness = await figures()
    expect(asBusiness).toMatchObject({ lossSen: RM(4000), form: 'B' })

    await updateSource(db, shop.id, sideFlags('ongoing'))
    const asGig = await figures()
    expect(asGig).toMatchObject({ lossSen: 0, form: 'BE', incomeSen: asBusiness.incomeSen })
    expect(asGig.taxSen).toBeGreaterThan(asBusiness.taxSen)
    expect(asGig.events).toEqual(asBusiness.events)
    expect(asGig.file.flatMap(g => g.rows.map(r => r.label))).not.toContain('Business loss this year')

    await updateSource(db, shop.id, sideFlags('oneOff'))
    expect(await figures()).toMatchObject({ lossSen: 0, taxSen: asGig.taxSen, form: 'BE' })
    await updateSource(db, shop.id, sideFlags('business'))
    expect(await figures()).toEqual(asBusiness)
  })

  it('forgets whether it is a business once the work is a one-off, and can be made unanswered again', async () => {
    const id = await person()
    const gig = await side(id, sideFlags('business'))
    const flags = async () => { const [s] = await db.select().from(schema.incomeSources).where(eq(schema.incomeSources.id, gig.id)); return [s?.isRegular, s?.isBusiness] }
    await updateSource(db, gig.id, { isRegular: false })
    expect(await flags()).toEqual([false, null])
    await updateSource(db, gig.id, { isRegular: true, isBusiness: null })
    expect(await flags()).toEqual([true, null])
    await updateSource(db, gig.id, { name: 'Riding' })
    expect(await flags()).toEqual([true, null])
    await updateSource(db, gig.id, sideFlags('ongoing'))
    await updateSource(db, gig.id, { name: 'Deliveries' })
    expect(await flags()).toEqual([true, false])
  })
})

describe('side work that is paid through a payroll', () => {
  it('becomes a job with the same money, keeps its costs without counting them, and goes back exactly', async () => {
    const id = await person()
    const gig = await side(id, { isRegular: true }, [paid(RM(8000)), { ...paid(RM(500)), date: '2025-12-20' }, cost(RM(300))])
    await updateSource(db, gig.id, { startDate: '2025-12-20' })
    const state = async () => {
      const view = await look(id)
      const [row] = await db.select().from(schema.incomeSources).where(eq(schema.incomeSources.id, gig.id))
      const events = (await db.select().from(schema.incomeEvents).where(eq(schema.incomeEvents.sourceId, gig.id))).map(e => [e.kind, e.date, e.amountSen]).sort()
      return { row, events, taxSen: view.confirmed.taxSen, incomeSen: view.confirmed.incomeSen, form: view.form, open: view.formOpen, source: view.sources.find(s => s.id === gig.id) }
    }
    const before = await state()
    expect(before).toMatchObject({ incomeSen: RM(72_000 + 7700), open: { id: gig.id } })

    await sideToJob(db, gig.id)
    const after = await state()
    expect(after).toMatchObject({ row: { kind: 'job' }, form: 'BE', open: null, incomeSen: RM(72_000 + 8000) })
    expect(after.events).toEqual([['bonus', '2025-12-20', RM(500)], ['bonus', '2026-03-01', RM(8000)], ['cost', '2026-03-02', RM(300)]])
    expect(after.source).toMatchObject({ kind: 'job', sen: RM(8000) })
    expect(after.source?.events.map(e => e.kind)).toEqual(['bonus'])
    await expect(sideToJob(db, gig.id)).rejects.toThrow('Only side work can be turned into a job.')

    await jobToSide(db, gig.id, before.row!.startDate)
    expect(await state()).toEqual(before)

    await sideToJob(db, gig.id)
    await addEvent(db, gig.id, { kind: 'rate', date: '2026-01-01', amountSen: RM(1000) })
    await expect(jobToSide(db, gig.id, before.row!.startDate)).rejects.toThrow('It has monthly pay now, so it stays a job.')
  })

  it('keeps a total typed for a year as that year\'s pay, and refuses payments that came from bank transfers', async () => {
    const id = await person()
    const gig = await side(id, sideFlags('ongoing'), [])
    await setSourceYear(db, gig.id, 2026, { totalSen: RM(9000) })
    await sideToJob(db, gig.id)
    expect((await look(id)).sources.find(s => s.id === gig.id)).toMatchObject({ kind: 'job', sen: RM(9000), basis: 'ea' })

    const other = await side(id, sideFlags('ongoing'), [], 'Riding')
    const [doc] = await db.insert(schema.documents).values({ personId: id, year: 2026, sha256: 'x', mime: 'application/pdf', sizeBytes: 1, fileName: 'credit.pdf' }).returning()
    await addEvent(db, other.id, { kind: 'paid', date: '2026-04-01', amountSen: RM(100), documentId: doc!.id })
    await expect(sideToJob(db, other.id)).rejects.toThrow(/accepted from bank transfers/)
    expect((await db.select().from(schema.incomeSources).where(eq(schema.incomeSources.id, other.id)))[0]?.kind).toBe('side')
  })
})

describe('where side work is added from', () => {
  it('remembers for a payer whether new side work is a business', async () => {
    const id = await person()
    await answerPayer(db, id, 'fabrikam', 'Fabrikam', { what: 'side', name: 'Fabrikam', ...sideFlags('ongoing') })
    await answerPayer(db, id, 'northwind', 'Northwind', { what: 'side', name: 'Northwind', isRegular: false, isBusiness: true })
    const rows = await db.select().from(schema.payerAnswers)
    expect(rows.map(r => [r.payerKey, r.isRegular, r.isBusiness]).sort()).toEqual([['fabrikam', true, false], ['northwind', false, null]])
  })
})

describe('the migration that adds the choice', () => {
  it('leaves work recorded as regular unanswered, with the tax it had', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'relio-side-work-'))
    try {
      await cp('./db/migrations', folder, { recursive: true })
      const path = join(folder, 'meta/_journal.json')
      const journal = JSON.parse(await readFile(path, 'utf8')) as { entries: { tag: string }[] }
      const mine = journal.entries.findIndex(e => e.tag.endsWith('_side_work_business'))
      expect(mine).toBeGreaterThan(0)
      await writeFile(path, JSON.stringify({ ...journal, entries: journal.entries.slice(0, mine) }))
      const client = new PGlite()
      const old = drizzle(client, { schema })
      await migrate(old, { migrationsFolder: folder })

      const [who, job, shop, gig, once, plain] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()]
      await client.query('insert into people (id, name, role, birth_date, gender) values ($1, $2, $3, $4, $5)', [who, 'Aina', 'taxpayer', '1990-05-01', 'female'])
      const source = (id: string, kind: string, name: string, regular: boolean | null) =>
        client.query('insert into income_sources (id, person_id, kind, name, start_date, is_regular) values ($1, $2, $3, $4, $5, $6)', [id, who, kind, name, '2026-01-01', regular])
      const event = (sourceId: string, kind: string, sen: number) =>
        client.query('insert into income_events (source_id, kind, date, amount_sen) values ($1, $2, $3, $4)', [sourceId, kind, '2026-03-01', sen])
      await source(job, 'job', 'Contoso', null)
      await event(job, 'rate', RM(6000))
      await source(shop, 'side', 'Shop', true)
      await event(shop, 'paid', RM(1000))
      await event(shop, 'cost', RM(5000))
      await source(gig, 'side', 'Deliveries', true)
      await event(gig, 'paid', RM(8000))
      await source(once, 'side', 'Wedding shoot', false)
      await event(once, 'paid', RM(700))
      await source(plain, 'side', 'Not asked', null)
      await client.query('insert into payer_answers (person_id, payer_key, payer_name, what, is_regular) values ($1, $2, $3, $4, $5)', [who, 'fabrikam', 'Fabrikam', 'side', true])

      await migrate(old, { migrationsFolder: './db/migrations' })
      const now = old as unknown as Db
      const rows = await now.select().from(schema.incomeSources)
      expect(Object.fromEntries(rows.map(r => [r.name, [r.isRegular, r.isBusiness]]))).toEqual({
        'Contoso': [null, null], 'Shop': [true, null], 'Deliveries': [true, null], 'Wedding shoot': [false, null], 'Not asked': [null, null],
      })
      expect(await now.select().from(schema.payerAnswers)).toMatchObject([{ payerKey: 'fabrikam', isRegular: true, isBusiness: null }])

      await savePersonYear(now, who, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
      const view = await yearView(now, who, 2026, TODAY)
      // What the year came to before the choice existed: both regular entries as business income, and the shop's loss off the rest.
      expect(view.confirmed).toMatchObject({ incomeSen: RM(72_000 + 8000 + 700), lossSen: RM(4000) })
      expect(view).toMatchObject({ form: 'BE', formBecause: null })
      expect(['Shop', 'Deliveries']).toContain(view.formOpen?.name)
      const settled = async (flags: ReturnType<typeof sideFlags>) => {
        await updateSource(now, shop, flags)
        await updateSource(now, gig, flags)
        return (await yearView(now, who, 2026, TODAY)).confirmed.taxSen
      }
      expect(await settled(sideFlags('business'))).toBe(view.confirmed.taxSen)
      expect(await settled(sideFlags('ongoing'))).toBeGreaterThan(view.confirmed.taxSen)
    }
    finally { await rm(folder, { recursive: true, force: true }) }
  })
})
