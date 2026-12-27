import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { z } from 'zod'
import * as schema from '../db/schema'

let folder: string
beforeAll(async () => { folder = await mkdtemp(join(tmpdir(), 'relio-migrations-')) })
afterAll(() => rm(folder, { recursive: true, force: true }))

const journalSchema = z.object({ entries: z.array(z.object({ tag: z.string() }).passthrough()) }).passthrough()

it('adds the rules tables to a database that is already in use, and keeps its records', async () => {
  await cp('./db/migrations', folder, { recursive: true })
  const path = join(folder, 'meta/_journal.json')
  const journal = journalSchema.parse(JSON.parse(await readFile(path, 'utf8')))
  await writeFile(path, JSON.stringify({ ...journal, entries: journal.entries.filter(e => e.tag < '0004') }))

  const client = new PGlite()
  const db = drizzle(client, { schema })
  await migrate(db, { migrationsFolder: folder })
  const tables = async () => (await client.query<{ name: string }>('select table_name as name from information_schema.tables where table_schema = \'public\'')).rows.map(r => r.name)
  expect(await tables()).toContain('rule_drafts')
  const id = randomUUID()
  await client.query('insert into people (id, name, role) values ($1, $2, $3)', [id, 'Aina', 'taxpayer'])

  await migrate(db, { migrationsFolder: './db/migrations' })
  expect(await tables()).toEqual(expect.arrayContaining(['rule_edits', 'rule_proposals']))
  expect(await tables()).not.toContain('rule_drafts')
  expect(await db.select().from(schema.people)).toMatchObject([{ id, name: 'Aina' }])
  expect(await db.select().from(schema.ruleEdits)).toEqual([])
})

it('moves a file kept from an email to the year of its own date, and nothing a person placed', async () => {
  await cp('./db/migrations', folder, { recursive: true, force: true })
  const path = join(folder, 'meta/_journal.json')
  const journal = journalSchema.parse(JSON.parse(await readFile(path, 'utf8')))
  await writeFile(path, JSON.stringify({ ...journal, entries: journal.entries.filter(e => e.tag < '0010') }))
  const client = new PGlite()
  const db = drizzle(client, { schema })
  await migrate(db, { migrationsFolder: folder })

  const [person, box, claim] = [randomUUID(), randomUUID(), randomUUID()]
  await client.query('insert into people (id, name, role) values ($1, $2, $3)', [person, 'Aina', 'taxpayer'])
  await client.query('insert into mailboxes (id, person_id, address, host, encrypted_password, since) values ($1, $2, $3, $4, $5, $6)', [box, person, 'a@example.org', 'imap.example.org', 'x', '2026-01-01'])
  await client.query('insert into claims (id, person_id, year, code, amount_sen, status) values ($1, $2, 2026, $3, 100, $4)', [claim, person, 'LIFESTYLE', 'confirmed'])
  const add = async (name: string, date: string | null, typed: string[] = []): Promise<string> => {
    const id = randomUUID()
    await client.query('insert into documents (id, person_id, year, sha256, mime, size_bytes, file_name, document_date, typed_fields) values ($1, $2, 2026, $3, $4, 1, $5, $6, $7)', [id, person, id, 'application/pdf', name, date, typed])
    return id
  }
  const kept = [await add('payslip', '2025-12-31'), await add('chosen', '2025-12-31', ['year']), await add('claimed', '2025-12-31'), await add('undated', null), await add('this year', '2026-01-05')]
  await add('uploaded', '2025-12-31')
  await client.query('insert into document_links (document_id, claim_id) values ($1, $2)', [kept[2], claim])
  await client.query('insert into mail_finds (mailbox_id, person_id, message_key, sent_on, status, document_ids) values ($1, $2, $3, $4, $5, $6)', [box, person, 'k', '2026-01-15', 'kept', kept])

  await migrate(db, { migrationsFolder: './db/migrations' })
  const rows = await db.select({ name: schema.documents.fileName, year: schema.documents.year }).from(schema.documents)
  expect(Object.fromEntries(rows.map(r => [r.name, r.year]))).toEqual({ 'payslip': 2025, 'chosen': 2026, 'claimed': 2026, 'undated': 2026, 'this year': 2026, 'uploaded': 2026 })
})

it('lines up one more look, for money received, through every year a mailbox was already gone through', async () => {
  await cp('./db/migrations', folder, { recursive: true, force: true })
  const path = join(folder, 'meta/_journal.json')
  const journal = journalSchema.parse(JSON.parse(await readFile(path, 'utf8')))
  await writeFile(path, JSON.stringify({ ...journal, entries: journal.entries.filter(e => e.tag < '0024_bank_credits') }))
  const client = new PGlite()
  const db = drizzle(client, { schema })
  await migrate(db, { migrationsFolder: folder })

  const [person, box, late] = [randomUUID(), randomUUID(), randomUUID()]
  const thisYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric' }).format(new Date()))
  await client.query('insert into people (id, name, role) values ($1, $2, $3)', [person, 'Aina', 'taxpayer'])
  const connect = (id: string, address: string, since: string) => client.query('insert into mailboxes (id, person_id, address, host, encrypted_password, since) values ($1, $2, $3, $4, $5, $6)', [id, person, address, 'imap.example.org', 'x', since])
  await connect(box, 'a@example.org', `${thisYear - 1}-01-01`)
  await connect(late, 'b@example.org', `${thisYear}-01-01`)
  await client.query('insert into mail_years (mailbox_id, year, done_at) values ($1, $2, now()), ($1, $3, null)', [box, thisYear - 3, thisYear - 2])

  await migrate(db, { migrationsFolder: './db/migrations' })
  const rows = await db.select().from(schema.mailRelooks)
  const years = (id: string) => rows.filter(r => r.mailboxId === id).map(r => r.year).sort()
  expect(years(box)).toEqual([thisYear - 3, thisYear - 2, thisYear - 1, thisYear])
  expect(years(late)).toEqual([thisYear])
  expect(rows.every(r => r.doneAt === null && Object.keys(r.folders).length === 0)).toBe(true)
  // Running the migrations again adds nothing: each is applied once.
  await migrate(db, { migrationsFolder: './db/migrations' })
  expect(await db.select().from(schema.mailRelooks)).toHaveLength(rows.length)
})
