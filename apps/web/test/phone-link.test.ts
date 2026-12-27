import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import * as h3 from 'h3'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import { qrCells, qrPath } from '../app/utils/qr'
import type { Db } from '../db/client'
import { documents, people, phoneLinkFiles, phoneLinks } from '../db/schema'
import type { Vault } from '../server/services/documents'
import { addChild, addTaxpayer } from '../server/services/people'
import { addPhoneKey } from '../server/services/phone-keys'
import { checkPhoneLink, openPhoneLink, startFile, stopPhoneLink, watchPhoneLink, type PhoneLinkView } from '../server/services/phone-links'
import * as input from '../server/utils/input'
import { signSession } from '../server/utils/session'
import { signInConfig } from '../server/utils/sign-in-config'
import { arrivedWords, LINK_BUSY, LINK_CAP_MS, LINK_ENDED, LINK_FULL, LINK_IDLE_MS, LINK_MAX_FILES, LINK_MAX_TRIES, notSendable, openFor, phoneAddress, phoneUrl, sentWords, statusWords, tokenIn } from '../shared/phone-link'
import { emptyTables, testDb } from './db'

const SECRET = 's'.repeat(32)
let db: Db
let vault: Vault
let me: string
let spouse: string
let server: Server
let origin: string
const roots: string[] = []

vi.mock('../db/client', () => ({ getDb: () => db }))

beforeAll(async () => {
  db = await testDb()
  // The routes use what Nitro puts in scope for them.
  for (const [name, value] of Object.entries({ ...h3, ...input, sessionKey: () => SECRET, vault: () => vault })) vi.stubGlobal(name, value)
  const router = h3.createRouter()
    .post('/api/phone-links', (await import('../server/api/phone-links/index.post')).default)
    .get('/api/phone-links/:id', (await import('../server/api/phone-links/[id].get')).default)
    .delete('/api/phone-links/:id', (await import('../server/api/phone-links/[id].delete')).default)
    .post('/api/from-phone', (await import('../server/api/from-phone/index.post')).default)
    .post('/api/from-phone/check', (await import('../server/api/from-phone/check.post')).default)
    .post('/api/phone', (await import('../server/api/phone.post')).default)
    .post('/api/documents', (await import('../server/api/documents/index.post')).default)
    .use('/**', h3.defineEventHandler(() => 'let in'))
  const app = h3.createApp().use((await import('../server/middleware/auth')).default).use(router)
  server = createServer(h3.toNodeListener(app))
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
beforeEach(async () => {
  await emptyTables(db)
  const root = await mkdtemp(join(tmpdir(), 'relio-test-'))
  roots.push(root)
  vault = { dir: join(root, 'documents'), key: 'k'.repeat(32), backupRunningFile: join(root, 'running') }
  me = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  await db.update(people).set({ createdAt: new Date('2026-01-01') }).where(eq(people.id, me))
  spouse = (await addTaxpayer(db, { name: 'Ben', birthDate: '1990-05-01', gender: 'male', spouseOf: me })).id
})
afterEach(() => { vi.unstubAllEnvs() })
afterAll(async () => {
  vi.unstubAllGlobals()
  await new Promise((done) => { server.close(done) })
  await Promise.all(roots.map(r => rm(r, { recursive: true, force: true })))
})

const png = (seed: string, size = 0): Buffer<ArrayBuffer> => Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.from(seed), Buffer.alloc(size)])
const signedIn = { 'cookie': `session=${signSession({ user: 'owner' }, SECRET)}`, 'sec-fetch-site': 'same-origin' }
const stored = () => db.select().from(documents)
const LAN = 'http://192.168.1.20:3000'

interface Made { id: string, url: string, token: string }
/** What the computer does when the button is pressed. */
async function make(personId = me, year = 2026, from = LAN): Promise<Made> {
  const response = await fetch(`${origin}/api/phone-links`, { method: 'POST', headers: { ...signedIn, 'content-type': 'application/json' }, body: JSON.stringify({ personId, year, origin: from }) })
  expect(response.status).toBe(200)
  const { id, url } = await response.json() as { id: string, url: string }
  return { id, url, token: url.slice(url.indexOf('#') + 1) }
}
const watch = async (id: string): Promise<PhoneLinkView> => await (await fetch(`${origin}/api/phone-links/${id}`, { headers: signedIn })).json() as PhoneLinkView
const stop = (id: string) => fetch(`${origin}/api/phone-links/${id}`, { method: 'DELETE', headers: signedIn })
const fromPhone = (token: string): Record<string, string> => ({ 'relio-link': token, 'sec-fetch-site': 'same-origin' })
/** What the phone's page does with one file. */
async function sendFile(token: string, name: string, bytes: Buffer<ArrayBuffer>, headers: Record<string, string> = {}) {
  const body = new FormData()
  body.append('file', new Blob([bytes]), name)
  const response = await fetch(`${origin}/api/from-phone`, { method: 'POST', body, headers: { ...fromPhone(token), 'relio-file-name': encodeURIComponent(name), ...headers } })
  return { status: response.status, body: await response.text() }
}
const check = async (token: string) => {
  const response = await fetch(`${origin}/api/from-phone/check`, { method: 'POST', headers: fromPhone(token) })
  return { status: response.status, body: await response.text() }
}

describe('opening a link for a phone', () => {
  it('is only for someone signed in', async () => {
    const body = JSON.stringify({ personId: me, year: 2026, origin: LAN })
    for (const headers of [{}, { cookie: 'session=nonsense' }, { 'relio-link': 'x'.repeat(43) }]) {
      const response = await fetch(`${origin}/api/phone-links`, { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', ...headers }, body })
      expect(response.status).toBe(401)
    }
    expect((await fetch(`${origin}/api/phone-links`, { method: 'POST', headers: { ...signedIn, 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' }, body })).status).toBe(403)
    expect(await db.select().from(phoneLinks)).toEqual([])
    const made = await make()
    expect((await fetch(`${origin}/api/phone-links/${made.id}`)).status).toBe(401)
    expect((await fetch(`${origin}/api/phone-links/${made.id}`, { method: 'DELETE', headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(401)
    expect((await watch(made.id)).open).toBe(true)
  })

  it('gives an address with a long random part after the #, and keeps only its hash', async () => {
    const made = await make()
    expect(made.url).toBe(`${LAN}/phone#${made.token}`)
    // 32 random bytes.
    expect(made.token).toMatch(/^[\w-]{43}$/)
    expect((await make()).token).not.toBe(made.token)
    const rows = await db.select().from(phoneLinks)
    expect(rows.find(r => r.id === made.id)?.sha256).toBe(createHash('sha256').update(made.token).digest('hex'))
    expect(JSON.stringify(rows)).not.toContain(made.token)
    // Seeing it again later is not possible.
    expect(JSON.stringify(await watch(made.id))).not.toContain(made.token)
  })

  it('is for one person who pays tax', async () => {
    const child = await addChild(db, { claimedBy: me, name: 'Cahaya', birthDate: '2020-01-01' })
    for (const personId of [child.id, '00000000-0000-4000-8000-000000000000']) {
      const response = await fetch(`${origin}/api/phone-links`, { method: 'POST', headers: { ...signedIn, 'content-type': 'application/json' }, body: JSON.stringify({ personId, year: 2026, origin: LAN }) })
      expect(response.status).toBe(404)
    }
    expect(await db.select().from(phoneLinks)).toEqual([])
  })

  it('uses PUBLIC_URL when it is set, and otherwise the address the browser is at', async () => {
    expect((await make(me, 2026, 'https://relio.example')).url).toMatch(/^https:\/\/relio\.example\/phone#/)
    vi.stubEnv('PUBLIC_URL', 'https://tax.example/')
    expect((await make(me, 2026, 'http://localhost:3000')).url).toMatch(/^https:\/\/tax\.example\/phone#/)
    expect(signInConfig({ PUBLIC_URL: ' https://tax.example ' }).publicOrigin).toBe('https://tax.example')
    for (const value of [undefined, '', 'tax.example', 'https://tax.example/app', 'ftp://tax.example', 'https://user@tax.example']) expect(signInConfig({ PUBLIC_URL: value }).publicOrigin).toBeNull()
  })

  it('shows no code for an address a phone cannot open, and says what to do', async () => {
    for (const from of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'http://app.localhost', 'http://0.0.0.0:3000']) {
      const response = await fetch(`${origin}/api/phone-links`, { method: 'POST', headers: { ...signedIn, 'content-type': 'application/json' }, body: JSON.stringify({ personId: me, year: 2026, origin: from }) })
      expect(response.status).toBe(422)
      expect((await response.json() as { statusMessage: string }).statusMessage).toBe('A phone cannot open this address. Open Relio by its network address, then try again.')
    }
    expect(await db.select().from(phoneLinks)).toEqual([])
    expect(phoneAddress(null, 'http://192.168.1.20:3000')).toEqual({ origin: 'http://192.168.1.20:3000' })
    expect(phoneAddress(null, 'https://relio.example/add?x=1')).toEqual({ origin: 'https://relio.example' })
    expect(phoneAddress('https://tax.example', 'http://localhost:3000')).toEqual({ origin: 'https://tax.example' })
    expect(phoneAddress('http://localhost:3000', 'http://192.168.1.20:3000')).toEqual({ origin: 'http://192.168.1.20:3000' })
    expect(phoneAddress(null, 'javascript:alert(1)')).toHaveProperty('problem')
    expect(phoneUrl('https://relio.example', 'abc')).toBe('https://relio.example/phone#abc')
  })
})

describe('how long a link lasts', () => {
  const t0 = new Date('2026-12-27T04:00:00Z')
  const after = (ms: number): Date => new Date(t0.getTime() + ms)
  const MINUTE = 60_000

  it('ends ten minutes after the computer last looked', async () => {
    expect([LINK_IDLE_MS, LINK_CAP_MS]).toEqual([10 * MINUTE, 60 * MINUTE])
    const { token } = await openPhoneLink(db, { personId: me, year: 2026 }, t0)
    expect(await checkPhoneLink(db, token, after(LINK_IDLE_MS - 1))).toEqual({ left: LINK_MAX_FILES })
    expect(await checkPhoneLink(db, token, after(LINK_IDLE_MS))).toBeNull()
  })

  it('stays open while the computer keeps looking, but never past an hour', async () => {
    const { id, token } = await openPhoneLink(db, { personId: me, year: 2026 }, t0)
    for (let minute = 5; minute < 60; minute += 5) {
      const view = await watchPhoneLink(db, id, after(minute * MINUTE))
      expect(view).toMatchObject({ open: true, secondsLeft: (60 - minute) * 60 })
    }
    expect(await checkPhoneLink(db, token, after(59 * MINUTE))).not.toBeNull()
    expect(await checkPhoneLink(db, token, after(LINK_CAP_MS))).toBeNull()
    expect(await watchPhoneLink(db, id, after(LINK_CAP_MS))).toMatchObject({ open: false, secondsLeft: 0 })
    // Looking again does not bring it back.
    expect(await checkPhoneLink(db, token, after(LINK_CAP_MS + 1))).toBeNull()
    await expect(startFile(db, token, 'a.png', after(LINK_CAP_MS))).rejects.toMatchObject({ statusCode: 410 })
  })

  it('cannot be brought back by looking once it has run out', async () => {
    const { id, token } = await openPhoneLink(db, { personId: me, year: 2026 }, t0)
    expect((await watchPhoneLink(db, id, after(11 * MINUTE))).open).toBe(false)
    expect(await checkPhoneLink(db, token, after(11 * MINUTE))).toBeNull()
  })

  it('ends at once when it is stopped, for good', async () => {
    const { id, token } = await openPhoneLink(db, { personId: me, year: 2026 }, t0)
    await stopPhoneLink(db, id, after(MINUTE))
    expect(await checkPhoneLink(db, token, after(MINUTE))).toBeNull()
    expect(await watchPhoneLink(db, id, after(MINUTE))).toMatchObject({ open: false, secondsLeft: 0 })
    await stopPhoneLink(db, id, after(2 * MINUTE))
    await stopPhoneLink(db, '00000000-0000-4000-8000-000000000000')
    await expect(watchPhoneLink(db, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ statusCode: 404 })
  })

  it('forgets links a day after they ended, with the names of what they sent', async () => {
    const old = await openPhoneLink(db, { personId: me, year: 2026 }, t0)
    await startFile(db, old.token, 'a.png', t0)
    const stopped = await openPhoneLink(db, { personId: me, year: 2026 }, after(23 * 60 * MINUTE))
    await stopPhoneLink(db, stopped.id, after(23 * 60 * MINUTE))
    await openPhoneLink(db, { personId: me, year: 2026 }, after(25 * 60 * MINUTE))
    expect((await db.select().from(phoneLinks)).map(r => r.id)).not.toContain(old.id)
    expect((await db.select().from(phoneLinks)).map(r => r.id)).toContain(stopped.id)
    expect(await db.select().from(phoneLinkFiles)).toEqual([])
  })

  it('says how long is left in plain words', () => {
    expect(openFor(60 * 60)).toBe('Open for 60 more minutes')
    expect(openFor(9 * 60 + 1)).toBe('Open for 10 more minutes')
    expect(openFor(9 * 60)).toBe('Open for 9 more minutes')
    expect(openFor(61)).toBe('Open for 2 more minutes')
    expect(openFor(60)).toBe('Open for 1 more minute')
    expect(openFor(1)).toBe('Open for 1 more minute')
  })
})

describe('sending from the phone', () => {
  it('keeps each file for the person and year the link was opened for, like any other upload', async () => {
    const { id, token } = await make(spouse, 2025)
    expect(await check(token)).toEqual({ status: 200, body: JSON.stringify({ left: LINK_MAX_FILES }) })
    expect(await sendFile(token, 'Klinik Contoh.png', png('one'))).toEqual({ status: 200, body: JSON.stringify({ ok: true }) })
    expect(await sendFile(token, 'second.png', png('two'))).toMatchObject({ status: 200 })
    const kept = await stored()
    expect(kept.map(d => [d.personId, d.year, d.fileName]).sort()).toEqual([[spouse, 2025, 'Klinik Contoh.png'], [spouse, 2025, 'second.png']])
    const view = await watch(id)
    expect(view).toMatchObject({ open: true, personId: spouse })
    expect(view.files.map(f => [f.name, f.status])).toEqual([['Klinik Contoh.png', 'added'], ['second.png', 'added']])
    expect(view.files[0]?.document).toEqual({ id: kept.find(d => d.fileName === 'Klinik Contoh.png')?.id, personId: spouse, year: 2025 })
    expect(await check(token)).toEqual({ status: 200, body: JSON.stringify({ left: LINK_MAX_FILES - 2 }) })
  })

  it('keeps one copy of a file that is already here, tells the computer, and tells the phone nothing', async () => {
    const body = new FormData()
    body.append('file', new Blob([png('same')]), 'mine.png')
    expect((await fetch(`${origin}/api/documents?person=${me}&year=2024`, { method: 'POST', body, headers: signedIn })).status).toBe(200)
    const { id, token } = await make(spouse, 2026)
    const fresh = await sendFile(token, 'new.png', png('new'))
    const copy = await sendFile(token, 'copy.png', png('same'))
    expect(copy).toEqual(fresh)
    expect((await stored()).map(d => d.fileName).sort()).toEqual(['mine.png', 'new.png'])
    const view = await watch(id)
    expect(view.files.map(f => f.status)).toEqual(['added', 'duplicate'])
    // Where the copy already is, so the computer can open it.
    expect(view.files[1]?.document).toMatchObject({ personId: me, year: 2024 })
  })

  it('takes the same kinds and sizes of file as any other upload, and shows the computer what it refused', async () => {
    const { id, token } = await make()
    expect(await sendFile(token, 'notes.txt', Buffer.from('hello'))).toMatchObject({ status: 415 })
    expect(await sendFile(token, 'huge.png', png('big', 25 * 1024 * 1024))).toMatchObject({ status: 413 })
    const empty = await fetch(`${origin}/api/from-phone`, { method: 'POST', body: new FormData(), headers: fromPhone(token) })
    expect(empty.status).toBe(400)
    const heic = await readFile('test/fixtures/receipt.heic')
    expect(await sendFile(token, 'IMG_0001.HEIC', Buffer.from(heic))).toMatchObject({ status: 200 })
    expect((await stored()).map(d => d.mime)).toEqual(['image/heic'])
    expect((await watch(id)).files.map(f => [f.name, f.status])).toEqual([['notes.txt', 'wrong'], ['huge.png', 'large'], ['File', 'failed'], ['IMG_0001.HEIC', 'added']])
    expect(Object.keys(statusWords).sort()).toEqual(['added', 'arriving', 'duplicate', 'failed', 'large', 'lost', 'wrong'])
  })

  it('shows a file on the computer while it is still arriving, and one that never finished', async () => {
    const t0 = new Date()
    const { id, token } = await openPhoneLink(db, { personId: me, year: 2026 }, t0)
    await startFile(db, token, 'slow.png', t0)
    expect((await watchPhoneLink(db, id, t0)).files).toMatchObject([{ name: 'slow.png', status: 'arriving', document: null }])
    // One at a time, so a link cannot fill the server's memory. Its own answer, so the phone knows to wait and send it again.
    await expect(startFile(db, token, 'next.png', t0)).rejects.toMatchObject({ statusCode: 409, statusMessage: LINK_BUSY })
    const later = new Date(t0.getTime() + 3 * 60_000)
    expect((await watchPhoneLink(db, id, later)).files).toMatchObject([{ name: 'slow.png', status: 'lost' }])
    await startFile(db, token, 'next.png', later)
  })

  it('takes a set number of files and tries, then no more', async () => {
    const { id, token } = await openPhoneLink(db, { personId: me, year: 2026 })
    await db.insert(phoneLinkFiles).values(Array.from({ length: LINK_MAX_FILES - 1 }, (_, i) => ({ linkId: id, fileName: `${i}.png`, status: 'added' as const })))
    expect(await check(token)).toMatchObject({ body: JSON.stringify({ left: 1 }) })
    expect(await sendFile(token, 'last.png', png('last'))).toMatchObject({ status: 200 })
    const full = await sendFile(token, 'more.png', png('more'))
    expect(full).toMatchObject({ status: 429 })
    expect(full.body).toContain(LINK_FULL)
    expect(await check(token)).toMatchObject({ status: 200, body: JSON.stringify({ left: 0 }) })
    expect((await stored()).map(d => d.fileName)).toEqual(['last.png'])

    const other = await openPhoneLink(db, { personId: me, year: 2026 })
    await db.insert(phoneLinkFiles).values(Array.from({ length: LINK_MAX_TRIES }, (_, i) => ({ linkId: other.id, fileName: `${i}.txt`, status: 'wrong' as const })))
    expect(await sendFile(other.token, 'more.png', png('again'))).toMatchObject({ status: 429 })
    expect(await check(other.token)).toMatchObject({ body: JSON.stringify({ left: 0 }) })
    expect((await stored()).map(d => d.fileName)).toEqual(['last.png'])
  })

  it('keeps two links apart', async () => {
    const mine = await make(me, 2026)
    const theirs = await make(spouse, 2025)
    await sendFile(mine.token, 'mine.png', png('mine'))
    await sendFile(theirs.token, 'theirs.png', png('theirs'))
    expect((await watch(mine.id)).files.map(f => f.name)).toEqual(['mine.png'])
    expect((await watch(theirs.id)).files.map(f => f.name)).toEqual(['theirs.png'])
    await stop(mine.id)
    expect(await sendFile(mine.token, 'late.png', png('late'))).toMatchObject({ status: 410 })
    expect(await sendFile(theirs.token, 'more.png', png('more'))).toMatchObject({ status: 200 })
    expect((await stored()).map(d => [d.fileName, d.personId]).sort()).toEqual([['mine.png', me], ['more.png', spouse], ['theirs.png', spouse]])
  })

  it('refuses a web page on another site that holds the link', async () => {
    const { token } = await make()
    expect(await sendFile(token, 'a.png', png('a'), { 'sec-fetch-site': 'cross-site' })).toMatchObject({ status: 403 })
    expect(await stored()).toEqual([])
  })
})

describe('the words on both screens', () => {
  it('says on the phone how many were sent, and how many were not', () => {
    expect(sentWords({ sent: 0, notSent: 0, left: 1 })).toBe('Sending 1 of 1')
    expect(sentWords({ sent: 6, notSent: 0, left: 9 })).toBe('Sending 7 of 15')
    expect(sentWords({ sent: 3, notSent: 2, left: 4 })).toBe('Sending 6 of 9')
    expect(sentWords({ sent: 1, notSent: 0, left: 0 })).toBe('1 sent')
    expect(sentWords({ sent: 12, notSent: 3, left: 0 })).toBe('12 sent, 3 not sent')
    expect(sentWords({ sent: 0, notSent: 2, left: 0 })).toBe('2 not sent')
  })

  it('says on the computer what was added, what it already had and what is still arriving', () => {
    expect(arrivedWords([])).toBe('0 added')
    expect(arrivedWords(['added'])).toBe('1 added')
    expect(arrivedWords(['added', 'added', 'duplicate', 'wrong', 'large', 'failed', 'lost'])).toBe('2 added, 1 already in Relio')
    expect(arrivedWords(['duplicate'])).toBe('1 already in Relio')
    expect(arrivedWords(['arriving'])).toBe('1 arriving')
    expect(arrivedWords(['added', 'arriving'])).toBe('1 added, 1 arriving')
    expect(arrivedWords(['wrong'])).toBe('0 added')
  })

  it('does not send a file the phone can tell is no use', () => {
    const limit = 25 * 1024 * 1024
    expect(notSendable(0, limit)).toBe('This file is empty')
    expect(notSendable(limit + 1, limit)).toBe('Larger than 25 MB')
    expect(notSendable(limit, limit)).toBeNull()
    expect(notSendable(1, limit)).toBeNull()
  })
})

describe('a link that does not work', () => {
  it('answers the same whether it was stopped, ran out, was never made or is not a link at all', async () => {
    const stopped = await make()
    await stop(stopped.id)
    const expired = await make()
    await db.update(phoneLinks).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(phoneLinks.id, expired.id))
    const never = 'n'.repeat(43)
    const answers = new Set<string>()
    for (const token of [stopped.token, expired.token, never, '', 'short', `${stopped.token}x`, 'ü'.repeat(43)]) {
      const headers: Record<string, string> = token ? { 'relio-link': encodeURIComponent(token) } : {}
      const checked = await fetch(`${origin}/api/from-phone/check`, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin', ...headers } })
      const body = new FormData()
      body.append('file', new Blob([png(token)]), 'a.png')
      const sent = await fetch(`${origin}/api/from-phone`, { method: 'POST', body, headers: { 'sec-fetch-site': 'same-origin', ...headers } })
      for (const response of [checked, sent]) {
        const answer = await response.json() as { statusCode: number, statusMessage: string }
        answers.add(JSON.stringify([response.status, answer.statusCode, answer.statusMessage, Object.keys(answer).sort()]))
      }
    }
    expect(answers.size).toBe(1)
    expect([...answers][0]).toContain(JSON.stringify([410, 410, LINK_ENDED]).slice(0, -1))
    expect(LINK_ENDED).toBe('This link has ended. Open a new one on your computer.')
    expect(await stored()).toEqual([])
    expect(await db.select().from(phoneLinkFiles)).toEqual([])
  })

  it('lets a file that was already arriving finish, and takes nothing after', async () => {
    const { id, token } = await make()
    const started = await startFile(db, token, 'a.png')
    await stop(id)
    expect(started.personId).toBe(me)
    expect(await sendFile(token, 'b.png', png('b'))).toMatchObject({ status: 410 })
  })
})

describe('what a link can do', () => {
  it('opens no door but its own two, and reads nothing through them', async () => {
    const { id, token } = await make()
    await sendFile(token, 'a.png', png('a'))
    const [kept] = await stored()
    const routes = readdirSync('server/api', { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts')).map((file) => {
      const [, path = '', method = ''] = /^(.*)\.(get|post|put|patch|delete)\.ts$/.exec(file) ?? []
      return { method: method.toUpperCase(), path: `/api/${path.replace(/\/?index$/, '').replaceAll('[id]', path.startsWith('phone-links') ? id : kept?.id ?? '').replaceAll('[year]', '2026')}` }
    })
    expect(routes.length).toBeGreaterThan(50)
    const doors = [...routes, ...['GET', 'PUT', 'DELETE', 'PATCH'].flatMap(method => [{ method, path: '/api/from-phone' }, { method, path: '/api/from-phone/check' }]), { method: 'POST', path: '/api/from-phone/' }, { method: 'POST', path: '/api//from-phone' }, { method: 'POST', path: `/api/from-phone/${id}` }, { method: 'GET', path: `/api/from-phone/${token}` }]
    const open: string[] = []
    for (const { method, path } of doors) {
      const response = await fetch(origin + path, { method, headers: { 'relio-link': token, 'relio-key': token, 'authorization': `Bearer ${token}`, 'cookie': `session=${token}`, 'sec-fetch-site': 'same-origin' } })
      if (response.status !== 401) open.push(`${method} ${path} ${response.status}`)
    }
    // The key route has its own keys, and tells this one it does not work.
    // Signing in has to be reachable signed out. Each of those checks its own proof, and none takes a link.
    expect(open.sort()).toEqual(['GET /api/auth/google 200', 'GET /api/auth/google/callback 200', 'GET /api/auth/ways 200', 'GET /api/health 200', 'POST /api/auth/passkey/options 200', 'POST /api/auth/passkey/verify 200', 'POST /api/from-phone 411', 'POST /api/from-phone/check 200', 'POST /api/login 200'])
    for (const path of ['/', '/records', '/settings', '/add', `/phone/${token}`]) expect((await fetch(origin + path, { redirect: 'manual', headers: { 'relio-link': token } })).status).toBe(302)
    // In the address instead of the header, it is not a link.
    expect((await fetch(`${origin}/api/from-phone/check?link=${token}`, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(410)
    expect((await fetch(`${origin}/api/from-phone/check`, { method: 'POST', headers: { 'sec-fetch-site': 'same-origin', 'cookie': `relio-link=${token}` } })).status).toBe(410)
  })

  it('tells the phone how many more files fit, and nothing else', async () => {
    const { token } = await make()
    const sent = await sendFile(token, 'Klinik Contoh.png', png('a'))
    const [kept] = await stored()
    for (const text of [sent.body, (await check(token)).body]) {
      for (const secret of [kept?.id ?? '', kept?.sha256 ?? '', me, 'Aina', 'Klinik', '2026']) expect(text).not.toContain(secret)
    }
    expect(Object.keys(JSON.parse((await check(token)).body) as object)).toEqual(['left'])
  })

  it('is not taken by the key route, and a phone key is not a link', async () => {
    const { token } = await make()
    const key = await addPhoneKey(db, me)
    expect((await fetch(`${origin}/api/phone`, { method: 'POST', headers: { 'relio-key': token }, body: png('a') })).status).toBe(401)
    expect(await sendFile(key, 'a.png', png('a'))).toMatchObject({ status: 410 })
    expect(await stored()).toEqual([])
  })

  it('lets the page a phone opens load without a sign-in, and nothing beside it', async () => {
    expect((await fetch(`${origin}/phone`, { redirect: 'manual' })).status).toBe(200)
    expect((await fetch(`${origin}/phone?x=1`, { redirect: 'manual' })).status).toBe(200)
    for (const path of ['/phone/', '/phone/x', '/phones', '/phone-links']) expect((await fetch(origin + path, { redirect: 'manual' })).status).toBe(302)
    expect((await fetch(`${origin}/phone`, { method: 'POST', redirect: 'manual', headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(302)
  })

  it('sends the page with no referrer and never from a cache, and the page asks for nothing that needs a sign-in', () => {
    const config = readFileSync('nuxt.config.ts', 'utf8')
    expect(config).toMatch(/'\/phone': \{ headers: \{[^}]*'Referrer-Policy': 'no-referrer'[^}]*'Cache-Control': 'no-store'/)
    const page = readFileSync('app/pages/phone.vue', 'utf8')
    expect(page).toContain('definePageMeta({ layout: \'bare\' })')
    expect(page).toContain('{ name: \'referrer\', content: \'no-referrer\' }')
    expect(page.match(/\/api\/[\w/-]+/g)?.every(path => path.startsWith('/api/from-phone'))).toBe(true)
    for (const used of ['useScope', 'useFetch', 'useYear', 'NuxtLink', 'navigateTo', 'href=']) expect(page).not.toContain(used)
    // The same pickers as the Add page, so HEIC photos and PDFs behave the same.
    const add = readFileSync('app/pages/add.vue', 'utf8')
    for (const input of ['accept="image/*" capture="environment"', 'accept="image/jpeg,image/png,image/heic,image/heif,application/pdf,.heic,.heif" multiple']) {
      expect(add).toContain(input)
      expect(page).toContain(input)
    }
  })

  it('reads the link from after the #, where servers never see it', () => {
    const token = 'a'.repeat(43)
    expect(tokenIn(`#${token}`)).toBe(token)
    for (const hash of ['', '#', '#short', `#${token}x`, `#${token}&x=1`, token.slice(1)]) expect(tokenIn(hash)).toBeNull()
  })

  it('writes nothing secret in the logs', async () => {
    const said: unknown[][] = []
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map(level => vi.spyOn(console, level).mockImplementation((...args) => { said.push(args) }))
    try {
      const { id, token } = await make()
      await sendFile(token, 'Klinik Contoh.png', png('a'))
      await sendFile(token, 'notes.txt', Buffer.from('hello'))
      await check(token)
      await watch(id)
      await stop(id)
      await sendFile(token, 'late.png', png('late'))
      const vaultDir = vault.dir
      // A failure while saving is the one thing the route itself reports.
      vault = { ...vault, dir: join(vaultDir, '\0') }
      const again = await make()
      expect((await sendFile(again.token, 'Bil Sulit.png', png('b'))).status).toBe(500)
      expect((await watch(again.id)).files.map(f => f.status)).toEqual(['failed'])
      const text = said.map(args => args.map(a => a instanceof Error ? `${a.message} ${a.stack}` : String(a)).join(' ')).join('\n')
      expect(text).toContain('[from-phone] a file could not be saved')
      for (const secret of [token, again.token, createHash('sha256').update(token).digest('hex'), 'Klinik', 'Sulit', 'relio-link']) expect(text).not.toContain(secret)
    }
    finally { for (const spy of spies) spy.mockRestore() }
  })
})

describe('the code on the screen', () => {
  it('reads back as the address, with a quiet edge, from one path a browser can scale', async () => {
    const url = phoneUrl('https://relio.example', 'q'.repeat(43))
    const cells = qrCells(url)
    const size = cells.length
    expect(cells.every(row => row.length === size)).toBe(true)
    // Four clear squares on every side.
    for (let i = 0; i < size; i++) for (const edge of [0, 1, 2, 3, size - 4, size - 3, size - 2, size - 1]) expect(cells[edge]?.[i] || cells[i]?.[edge]).toBe(false)
    const path = qrPath(cells)
    expect(path).toMatch(/^(M\d+ \d+h\d+v1h-\d+z)+$/)

    const scale = 6
    const side = size * scale
    const data = new Uint8ClampedArray(side * side * 4).fill(255)
    for (const [, x, y, w] of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
      for (let py = Number(y) * scale; py < (Number(y) + 1) * scale; py++) {
        for (let px = Number(x) * scale; px < (Number(x) + Number(w)) * scale; px++) data.fill(0, (py * side + px) * 4, (py * side + px) * 4 + 3)
      }
    }
    const wasm = await readFile(createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'))
    await prepareZXingModule({ overrides: { wasmBinary: new Uint8Array(wasm).buffer }, fireImmediately: true })
    const found = await readBarcodes({ data, width: side, height: side, colorSpace: 'srgb' }, { formats: ['QRCode'] })
    expect(found.map(code => code.text)).toEqual([url])
  })

  it('is drawn dark on white whatever the theme, with a viewBox, at 240 px', () => {
    const component = readFileSync('app/components/QrCode.vue', 'utf8')
    expect(component).toMatch(/:viewBox="`0 0 \$\{size\} \$\{size\}`"/)
    expect(component).toContain('fill="#fff"')
    expect(component).toContain('fill="#000"')
    expect(component).toContain('size-60')
    expect(component).not.toMatch(/https?:\/\//)
  })
})
