import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { firstRows, opensLine, usedLine } from '../app/utils/file-passwords'
import type { Db } from '../db/client'
import * as schema from '../db/schema'
import { documentPay, documents, filePasswords } from '../db/schema'
import { binDocument, purgeDocuments, type Vault } from '../server/services/documents'
import {
  MOST_PASSWORDS, addFilePassword, forgetRemovedPasswords, listFilePasswords, passwordsFor, rememberPassword, removeFilePassword, restoreFilePassword, showFilePassword,
  type SavedPassword,
} from '../server/services/file-passwords'
import { addTaxpayer } from '../server/services/people'
import { addDocument, readDocument, readWithProvider, unlockDocument } from '../server/services/reading'
import { emptyTables, testDb } from './db'
import { lockedPdf } from './locked-pdf'

const TODAY = '2026-12-26'
const KEY = 'a-test-key-that-is-long-enough-for-this'
const HOUR = 3_600_000

let db: Db
let vault: Vault
let me: string
let spouse: string

beforeAll(async () => {
  db = await testDb()
  vault = { dir: await mkdtemp(join(tmpdir(), 'relio-file-passwords-')), key: KEY }
})
afterAll(() => rm(vault.dir, { recursive: true, force: true }))
beforeEach(async () => {
  await emptyTables(db)
  me = (await addTaxpayer(db, { name: 'Aida', birthDate: null, gender: null })).id
  spouse = (await addTaxpayer(db, { name: 'Bakar', birthDate: null, gender: null, spouseOf: me, marriedSince: 2020 })).id
})

const slip = (line: string, password = '900101', personId = me) => addDocument(db, vault, { personId, year: 2026, fileName: `${line}.pdf`, bytes: lockedPdf([line, 'Total RM 250.00'], password) }, TODAY)
const only = async (personId = me): Promise<SavedPassword> => {
  const rows = (await listFilePasswords(db)).filter(p => p.personId === personId)
  expect(rows).toHaveLength(1)
  return rows[0]!
}
const total = async (id: string): Promise<number | null> => (await db.select().from(documents).where(eq(documents.id, id)))[0]!.totalSen

describe('the list of saved file passwords', () => {
  it('says whose each one is and when it was saved, and never the password', async () => {
    expect(await listFilePasswords(db)).toEqual([])
    expect(await addFilePassword(db, KEY, me, 'S3cret-900101')).toBe(true)
    expect(await addFilePassword(db, KEY, spouse, 'other-pass')).toBe(true)
    const list = await listFilePasswords(db)
    expect(list.map(p => p.personId).sort()).toEqual([me, spouse].sort())
    expect(list.find(p => p.personId === me)).toEqual({ id: expect.any(String), personId: me, savedOn: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), lastUsedOn: null, counted: true, opens: 0, payslips: false, from: null })
    const sent = JSON.stringify(list)
    expect(sent).not.toContain('S3cret-900101')
    expect(sent).not.toContain('other-pass')
    expect(sent).not.toMatch(/encrypted/i)
    expect(JSON.stringify((await db.execute('select * from file_passwords')).rows)).not.toContain('S3cret-900101')
  })

  it('shows one password only when asked for it, to the person it belongs to', async () => {
    await addFilePassword(db, KEY, me, 'S3cret-900101')
    const { id } = await only()
    expect(await showFilePassword(db, KEY, me, id)).toBe('S3cret-900101')
    await expect(showFilePassword(db, KEY, spouse, id)).rejects.toMatchObject({ statusCode: 404 })
    await expect(showFilePassword(db, KEY, me, randomUUID())).rejects.toMatchObject({ statusCode: 404 })
  })

  it('counts the documents a password opened, and when it was last used', async () => {
    const first = await slip('January')
    await unlockDocument(db, vault, first.id, '900101', TODAY)
    expect(await only()).toMatchObject({ opens: 1, payslips: false, from: null, counted: true, lastUsedOn: expect.stringMatching(/^2\d{3}-/) })
    await slip('February')
    await slip('March')
    expect((await only()).opens).toBe(3)
    // Reading one again does not count it twice.
    await readDocument(db, vault, first.id, TODAY)
    expect((await only()).opens).toBe(3)
  })

  it('says what they are when every one is a payslip from the same employer', async () => {
    const ids = [(await slip('January')).id]
    await unlockDocument(db, vault, ids[0]!, '900101', TODAY)
    ids.push((await slip('February')).id)
    for (const documentId of ids) await db.insert(documentPay).values({ documentId, form: 'payslip', year: 2026, employer: 'Contoso Sdn Bhd' })
    expect(await only()).toMatchObject({ opens: 2, payslips: true, from: 'Contoso Sdn Bhd' })
    const other = await slip('Statement')
    await db.update(documents).set({ vendor: 'Fabrikam Bank' }).where(eq(documents.id, other.id))
    expect(await only()).toMatchObject({ opens: 3, payslips: false, from: null })
  })

  it('names who the files are from when they share a sender and are not payslips', async () => {
    const a = await slip('One')
    await unlockDocument(db, vault, a.id, '900101', TODAY)
    const b = await slip('Two')
    await db.update(documents).set({ vendor: 'Fabrikam Bank' })
    expect(await only()).toMatchObject({ opens: 2, payslips: false, from: 'Fabrikam Bank' })
    await db.update(documents).set({ vendor: null }).where(eq(documents.id, b.id))
    expect((await only()).from).toBeNull()
  })

  it('stops counting a document that is deleted for good', async () => {
    const a = await slip('One')
    await unlockDocument(db, vault, a.id, '900101', TODAY)
    await binDocument(db, a.id)
    expect((await only()).opens).toBe(1)
    await db.update(documents).set({ binnedAt: new Date(Date.now() - 40 * 24 * HOUR) })
    await purgeDocuments(db, vault)
    expect(await only()).toMatchObject({ opens: 0, lastUsedOn: expect.any(String) })
  })

  it('keeps each person\'s passwords and counts apart', async () => {
    const mine = await slip('Mine')
    await unlockDocument(db, vault, mine.id, '900101', TODAY)
    const theirs = await slip('Theirs', '900101', spouse)
    expect(await total(theirs.id)).toBeNull()
    await unlockDocument(db, vault, theirs.id, '900101', TODAY)
    expect((await only(me)).opens).toBe(1)
    expect((await only(spouse)).opens).toBe(1)
    expect((await only(me)).id).not.toBe((await only(spouse)).id)
  })
})

describe('adding a file password', () => {
  it('saves it for later locked files, and says quietly when it is already saved', async () => {
    expect(await addFilePassword(db, KEY, me, '900101')).toBe(true)
    expect(await addFilePassword(db, KEY, me, '900101')).toBe(false)
    expect(await addFilePassword(db, KEY, spouse, '900101')).toBe(true)
    expect(await listFilePasswords(db)).toHaveLength(2)
    const added = await slip('January')
    expect(await total(added.id)).toBe(250_00)
    expect(await only()).toMatchObject({ opens: 1 })
  })

  it('is refused for someone who is not a taxpayer here, and past a sensible number', async () => {
    await expect(addFilePassword(db, KEY, randomUUID(), '900101')).rejects.toMatchObject({ statusCode: 404 })
    for (let i = 0; i < MOST_PASSWORDS; i++) await addFilePassword(db, KEY, me, `p${i}`)
    const refused = await addFilePassword(db, KEY, me, 'one-too-many').catch((e: unknown) => e)
    expect(refused).toMatchObject({ statusCode: 422 })
    expect(String(refused)).not.toContain('one-too-many')
    expect(await addFilePassword(db, KEY, me, 'p3')).toBe(false)
    expect(await addFilePassword(db, KEY, spouse, 'one-too-many')).toBe(true)
  })
})

describe('removing a file password', () => {
  it('stops it being tried, keeps what was read, and asks again at the next file', async () => {
    const first = await slip('January')
    await unlockDocument(db, vault, first.id, '900101', TODAY)
    const { id } = await only()
    await removeFilePassword(db, me, id)
    expect(await listFilePasswords(db)).toEqual([])
    expect(await passwordsFor(db, KEY, me)).toEqual([])
    expect(await total(first.id)).toBe(250_00)
    await expect(readWithProvider(db, vault, first.id, async () => { throw new Error('not asked') }, TODAY)).rejects.toMatchObject({ statusCode: 423 })
    const second = await slip('February')
    expect(await total(second.id)).toBeNull()
    await expect(showFilePassword(db, KEY, me, id)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('is undone exactly: the same row, with what it opened', async () => {
    const first = await slip('January')
    await unlockDocument(db, vault, first.id, '900101', TODAY)
    await slip('February')
    const before = await only()
    const [row] = await db.select().from(filePasswords)
    await removeFilePassword(db, me, before.id)
    await restoreFilePassword(db, me, before.id)
    expect(await only()).toEqual(before)
    expect(await db.select().from(filePasswords)).toEqual([row])
    expect(await showFilePassword(db, KEY, me, before.id)).toBe('900101')
    expect(await total((await slip('March')).id)).toBe(250_00)
  })

  it('refuses another person\'s password, and one that is not there', async () => {
    await addFilePassword(db, KEY, me, '900101')
    const { id } = await only()
    await expect(removeFilePassword(db, spouse, id)).rejects.toMatchObject({ statusCode: 404 })
    expect(await passwordsFor(db, KEY, me)).toEqual(['900101'])
    await removeFilePassword(db, me, id)
    await expect(restoreFilePassword(db, spouse, id)).rejects.toMatchObject({ statusCode: 404 })
    expect(await passwordsFor(db, KEY, me)).toEqual([])
    await expect(removeFilePassword(db, me, randomUUID())).rejects.toMatchObject({ statusCode: 404 })
    await expect(restoreFilePassword(db, me, randomUUID())).rejects.toMatchObject({ statusCode: 404 })
  })

  it('can be pressed twice, and undone twice', async () => {
    await addFilePassword(db, KEY, me, '900101')
    const { id } = await only()
    await removeFilePassword(db, me, id)
    await removeFilePassword(db, me, id)
    await restoreFilePassword(db, me, id)
    await restoreFilePassword(db, me, id)
    expect((await only()).id).toBe(id)
  })

  it('deletes it for good an hour later, when Undo is long gone', async () => {
    await addFilePassword(db, KEY, me, '900101')
    const { id } = await only()
    await addFilePassword(db, KEY, me, 'kept')
    const at = new Date('2026-12-26T02:00:00Z')
    await removeFilePassword(db, me, id, at)
    expect(await forgetRemovedPasswords(db, new Date(at.getTime() + HOUR - 1000))).toBe(0)
    expect(await db.select().from(filePasswords)).toHaveLength(2)
    expect(await forgetRemovedPasswords(db, new Date(at.getTime() + HOUR + 1000))).toBe(1)
    expect((await db.select().from(filePasswords)).map(r => r.id)).not.toContain(id)
    await expect(restoreFilePassword(db, me, id)).rejects.toMatchObject({ statusCode: 404 })
    expect(await passwordsFor(db, KEY, me)).toEqual(['kept'])
  })

  it('comes back as the same row when the password is typed or added again before then', async () => {
    const first = await slip('January')
    await unlockDocument(db, vault, first.id, '900101', TODAY)
    const before = await only()
    await removeFilePassword(db, me, before.id)
    expect(await addFilePassword(db, KEY, me, '900101')).toBe(true)
    expect(await only()).toMatchObject({ id: before.id, opens: 1 })
    await removeFilePassword(db, me, before.id)
    await rememberPassword(db, KEY, me, '900101')
    await restoreFilePassword(db, me, before.id)
    expect((await only()).id).toBe(before.id)
    expect(await db.select().from(filePasswords)).toHaveLength(1)
  })
})

describe('a password saved before Relio noted what each one opens', () => {
  let folder: string
  beforeAll(async () => { folder = await mkdtemp(join(tmpdir(), 'relio-file-password-migration-')) })
  afterAll(() => rm(folder, { recursive: true, force: true }))

  it('is kept working and marked as not counted, while new ones are counted', async () => {
    await cp('./db/migrations', folder, { recursive: true })
    const path = join(folder, 'meta/_journal.json')
    const journal = z.object({ entries: z.array(z.object({ tag: z.string() }).passthrough()) }).passthrough().parse(JSON.parse(await readFile(path, 'utf8')))
    expect(journal.entries.map(e => e.tag)).toContain('0016_file_password_uses')
    await writeFile(path, JSON.stringify({ ...journal, entries: journal.entries.filter(e => e.tag < '0016') }))
    const client = new PGlite()
    const old = drizzle(client, { schema })
    await migrate(old, { migrationsFolder: folder })
    const person = randomUUID()
    await client.query('insert into people (id, name, role) values ($1, $2, $3)', [person, 'Aida', 'taxpayer'])
    await rememberPasswordBefore(client, person)

    await migrate(old, { migrationsFolder: './db/migrations' })
    expect(await passwordsFor(old, KEY, person)).toEqual(['900101'])
    expect(await listFilePasswords(old)).toMatchObject([{ personId: person, counted: false, opens: 0, lastUsedOn: null }])
    await addFilePassword(old, KEY, person, 'new')
    expect((await listFilePasswords(old)).map(p => p.counted).sort()).toEqual([false, true])
  })

  /** As 0015 and earlier stored one: the encrypted password and nothing about its use. */
  async function rememberPasswordBefore(client: PGlite, personId: string): Promise<void> {
    const { encryptText } = await import('../server/utils/encryption')
    await client.query('insert into file_passwords (person_id, encrypted_password) values ($1, $2)', [personId, encryptText('900101', KEY)])
  }
})

describe('what a saved password is shown as', () => {
  const saved = (over: Partial<SavedPassword> = {}): SavedPassword => ({ id: '1', personId: 'p', savedOn: '2026-12-03', lastUsedOn: '2026-12-12', counted: true, opens: 0, payslips: false, from: null, ...over })

  it('leads with what it opens', () => {
    expect(opensLine(saved({ opens: 11, payslips: true, from: 'Contoso Sdn Bhd' }))).toBe('Opens 11 payslips from Contoso Sdn Bhd')
    expect(opensLine(saved({ opens: 1, payslips: true, from: null }))).toBe('Opens 1 payslip')
    expect(opensLine(saved({ opens: 3 }))).toBe('Opens 3 files')
    expect(opensLine(saved({ opens: 1, from: 'Fabrikam Bank' }))).toBe('Opens 1 file from Fabrikam Bank')
  })
  it('does not guess a count for one saved before counting began', () => {
    expect(opensLine(saved({ counted: false, lastUsedOn: null }))).toBe('Saved on 3 Dec 2026')
    expect(usedLine(saved({ counted: false, lastUsedOn: null }))).toBeNull()
    expect(opensLine(saved({ counted: false, opens: 3 }))).toBe('Opens at least 3 files')
    // The count may be short, and that is said beside the number, not after a long employer name.
    expect(opensLine(saved({ counted: false, opens: 1, payslips: true, from: 'NORTHWIND LOGISTICS (MALAYSIA) SDN BHD' }))).toBe('Opens at least 1 payslip from NORTHWIND LOGISTICS (MALAYSIA) SDN BHD')
    expect(opensLine(saved({ counted: false, opens: 0 }))).toBe('Saved on 3 Dec 2026')
    expect(usedLine(saved({ counted: false, opens: 0 }))).toBe('Last used 12 Dec 2026')
  })
  it('says when nothing kept needs it', () => {
    expect(opensLine(saved({ lastUsedOn: null }))).toBe('Not used yet')
    expect(usedLine(saved({ lastUsedOn: null }))).toBe('Saved on 3 Dec 2026')
    expect(opensLine(saved())).toBe('No kept file needs it')
    expect(usedLine(saved())).toBe('Last used 12 Dec 2026')
    expect(usedLine(saved({ opens: 2 }))).toBe('Last used 12 Dec 2026')
  })
})

describe('a long list of saved passwords', () => {
  const rows = (n: number): number[] => Array.from({ length: n }, (_, i) => i)
  it('shows a short list whole, and never hides just one', () => {
    expect(firstRows(rows(2), false)).toEqual({ rows: [0, 1], more: 0 })
    expect(firstRows(rows(6), false)).toEqual({ rows: rows(6), more: 0 })
  })
  it('shows the first five of a longer one until asked for the rest', () => {
    expect(firstRows(rows(26), false)).toEqual({ rows: [0, 1, 2, 3, 4], more: 21 })
    expect(firstRows(rows(26), true)).toEqual({ rows: rows(26), more: 0 })
  })
})
