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
