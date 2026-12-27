import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { eq } from 'drizzle-orm'
import * as h3 from 'h3'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../db/client'
import { documents, people, phoneKeys } from '../db/schema'
import type { Vault } from '../server/services/documents'
import { addSource } from '../server/services/income'
import { addChild, addTaxpayer } from '../server/services/people'
import { addPhoneKey, listPhoneKeys, removePhoneKey } from '../server/services/phone-keys'
import * as input from '../server/utils/input'
import { readLimited } from '../server/utils/read-limited'
import { signSession } from '../server/utils/session'
import { MAX_SHARE_BYTES, MAX_SHARE_FILES, notSaved, sharedFrom, sharePath } from '../shared/share'
import { emptyTables, testDb } from './db'

const SECRET = 's'.repeat(32)
let db: Db
let brokenDb = false
let vault: Vault
let me: string
let spouse: string
let server: Server
let origin: string
const roots: string[] = []

vi.mock('../db/client', () => ({ getDb: () => {
  if (brokenDb) throw new Error('connection refused')
  return db
} }))


beforeAll(async () => {
  db = await testDb()
  // The routes use what Nitro puts in scope for them.
  for (const [name, value] of Object.entries({ ...h3, ...input, sessionKey: () => SECRET, vault: () => vault })) vi.stubGlobal(name, value)
  const router = h3.createRouter()
    .post('/share', (await import('../server/routes/share.post')).default)
    .post('/api/phone', (await import('../server/api/phone.post')).default)
    .post('/api/documents', (await import('../server/api/documents/index.post')).default)
    .use('/**', h3.defineEventHandler(() => 'let in'))
  const app = h3.createApp().use((await import('../server/middleware/auth')).default).use(router)
  server = createServer(h3.toNodeListener(app))
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
beforeEach(async () => {
  brokenDb = false
  await emptyTables(db)
  const root = await mkdtemp(join(tmpdir(), 'relio-test-'))
  roots.push(root)
  vault = { dir: join(root, 'documents'), key: 'k'.repeat(32), backupRunningFile: join(root, 'running') }
  me = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  // Two people added in the same instant have no first one.
  await db.update(people).set({ createdAt: new Date('2026-01-01') }).where(eq(people.id, me))
  spouse = (await addTaxpayer(db, { name: 'Ben', birthDate: '1990-05-01', gender: 'male', spouseOf: me })).id
})
afterAll(async () => {
  vi.unstubAllGlobals()
  await new Promise((done) => { server.close(done) })
  await Promise.all(roots.map(r => rm(r, { recursive: true, force: true })))
})

const png = (seed: string, size = 0): Buffer<ArrayBuffer> => Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.from(seed), Buffer.alloc(size)])
const session = (): string => `session=${signSession({ user: 'owner' }, SECRET)}`
const stored = () => db.select().from(documents)
const thisYear = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Kuala_Lumpur', year: 'numeric' }).format())

type Sent = [name: string, bytes: Buffer<ArrayBuffer>]
async function share(files: Sent[], headers: Record<string, string> = {}) {
  const body = new FormData()
  for (const [name, bytes] of files) body.append('file', new Blob([bytes]), name)
  const response = await fetch(`${origin}/share`, { method: 'POST', body, redirect: 'manual', headers: { 'cookie': session(), 'sec-fetch-site': 'same-origin', ...headers } })
  const to = new URL(response.headers.get('location') ?? '/none', origin)
  return { status: response.status, to, result: sharedFrom(Object.fromEntries(to.searchParams)) }
}
const post = (key: string | null, bytes: Buffer<ArrayBuffer>, headers: Record<string, string> = {}) =>
  fetch(`${origin}/api/phone`, { method: 'POST', body: bytes, headers: { ...(key === null ? {} : { 'relio-key': key }), ...headers } })

describe('sharing from Android', () => {
  it('saves every file for the chosen person, in the year Relio opens on', async () => {
    const { status, to, result } = await share([['a.png', png('a')], ['b.png', png('b')]], { cookie: `${session()}; person=${spouse}` })
    expect(status).toBe(303)
    expect(to.pathname).toBe('/share')
    expect((await stored()).map(d => [d.fileName, d.personId, d.year, d.kind])).toEqual([['a.png', spouse, thisYear, null], ['b.png', spouse, thisYear, null]])
    expect(result).toEqual({ saved: (await stored()).map(d => d.id), had: [], refused: {} })
  })
  it('falls back to the first person when the cookie names nobody who pays tax', async () => {
    const child = await addChild(db, { name: 'Sofia', birthDate: '2021-01-01', claimedBy: me })
    await share([['a.png', png('a')]], { cookie: `${session()}; person=${child.id}` })
    await share([['b.png', png('b')]], { cookie: `${session()}; person=nonsense` })
    expect((await stored()).map(d => d.personId)).toEqual([me, me])
  })
  it('saves what it can and counts what it cannot', async () => {
    await share([['old.png', png('old')]])
    const [old] = await stored()
    const { result } = await share([['old.png', png('old')], ['new.png', png('new')], ['page.png', Buffer.from('<html>')], ['big.png', png('big', 25 * 1024 * 1024)]])
    expect(result.had).toEqual([old?.id])
    expect(result.saved).toHaveLength(1)
    expect(result.refused).toEqual({ type: 1, large: 1 })
    expect(await stored()).toHaveLength(2)
  })
  it('says so when too many files or too much comes at once', async () => {
    const { result } = await share(Array.from({ length: MAX_SHARE_FILES + 2 }, (_, i): Sent => [`${i}.png`, png(`${i}`)]))
    expect(result.saved).toHaveLength(MAX_SHARE_FILES)
    expect(result.refused).toEqual({ many: 2 })
    const huge = await declare('/share', MAX_SHARE_BYTES * 4 + 1, { 'cookie': session(), 'content-type': 'multipart/form-data; boundary=x' })
    expect(huge.location).toBe('/share?together=1')
  })
  it('never ends in silence when nothing could be saved', async () => {
    expect((await share([])).result.refused).toEqual({ failed: 1 })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    brokenDb = true
    expect((await share([['a.png', png('a')]])).result.refused).toEqual({ failed: 1 })
    expect(quiet).toHaveBeenCalledOnce()
    quiet.mockRestore()
    brokenDb = false
    await db.delete(people)
    expect((await share([['a.png', png('a')]])).result.refused).toEqual({ nobody: 1 })
    for (const say of Object.values(notSaved)) expect(say(2)).toMatch(/\.$/)
  })
  it('sends someone who is not signed in to sign in, and keeps nothing', async () => {
    const { status, to } = await share([['a.png', png('a')]], { cookie: '' })
    expect(status).toBe(303)
    expect(to.pathname + to.search).toBe('/login?shared=1')
    expect(await stored()).toHaveLength(0)
  })
  it('refuses a form another site sends, even with a session', async () => {
    for (const site of ['cross-site', 'same-site']) expect((await share([['a.png', png('a')]], { 'sec-fetch-site': site })).status).toBe(403)
    expect(await stored()).toHaveLength(0)
    // Older versions of Chrome send a share as if the address had been typed.
    expect((await share([['a.png', png('a')]], { 'sec-fetch-site': 'none' })).status).toBe(303)
    expect(await stored()).toHaveLength(1)
  })
  it('reads back only what it wrote', () => {
    const id = crypto.randomUUID()
    expect(sharedFrom({ saved: `${id},<b>`, had: ['x'], type: '-1', large: 'many', other: '1' })).toEqual({ saved: [id], had: [], refused: {} })
    expect(sharePath({ saved: [id], had: [], refused: { type: 2 } })).toBe(`/share?saved=${id}&type=2`)
  })
})

/** Announces a size without sending that much. */
const declare = (path: string, length: number, headers: Record<string, string>) => new Promise<{ status?: number, location?: string, body: string }>((done, fail) => {
  const req = request(origin + path, { method: 'POST', headers: { ...headers, 'content-length': String(length) } }, (res) => {
    let body = ''
    res.on('data', (chunk: Buffer) => { body += chunk.toString() })
    res.on('end', () => {
      done({ status: res.statusCode, location: res.headers.location, body })
      req.destroy()
    })
  })
  req.on('error', fail)
  req.flushHeaders()
})
const unannounced = (key: string, chunks: Buffer[]) => new Promise<{ status?: number, body: string }>((done, fail) => {
  const req = request(`${origin}/api/phone`, { method: 'POST', headers: { 'relio-key': key } }, (res) => {
    let body = ''
    res.on('data', (chunk: Buffer) => { body += chunk.toString() })
    res.on('end', () => { done({ status: res.statusCode, body }) })
  })
  req.on('error', fail)
  for (const chunk of chunks) req.write(chunk)
  req.end()
})

describe('adding with a phone key', () => {
  it('saves for the person the key belongs to and answers in one sentence', async () => {
    const response = await post(await addPhoneKey(db, spouse), png('a'))
    expect([response.status, await response.text()]).toEqual([200, 'Saved to Relio.'])
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8')
    const [saved] = await stored()
    expect(saved).toMatchObject({ personId: spouse, year: thisYear, kind: null, mime: 'image/png' })
    expect(saved?.fileName).toMatch(/^From phone \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.png$/)
  })
  it('files into last year while that is the year Relio opens on', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-02-01T04:00:00Z') })
    try {
      await addSource(db, { personId: me, kind: 'job', name: 'Contoso', startDate: '2025-01-01', monthlySen: 500_000 })
      await post(await addPhoneKey(db, me), png('a'))
      await share([['b.png', png('b')]])
      expect((await stored()).map(d => d.year)).toEqual([2025, 2025])
    }
    finally { vi.useRealTimers() }
  })
  it('does not let a key find out what is already kept', async () => {
    await share([['a.png', png('a')]], { cookie: `${session()}; person=${me}` })
    const response = await post(await addPhoneKey(db, spouse), png('a'))
    expect([response.status, await response.text()]).toEqual([200, 'Saved to Relio.'])
    expect(await stored()).toHaveLength(1)
  })
  it('keeps only a hash of the key, and shows when it was last used', async () => {
    const key = await addPhoneKey(db, me)
    expect(key).toMatch(/^[\w-]{43}$/)
    const [row] = await db.select().from(phoneKeys)
    expect(row?.sha256).toBe(createHash('sha256').update(key).digest('hex'))
    expect(JSON.stringify(row)).not.toContain(key)
    expect(await listPhoneKeys(db)).toEqual([{ id: row?.id, personId: me, madeOn: expect.any(String), lastUsedOn: null }])
    await post(key, png('a'))
    expect((await listPhoneKeys(db))[0]?.lastUsedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
  it('refuses a missing, wrong or removed key', async () => {
    const key = await addPhoneKey(db, me)
    const [row] = await db.select().from(phoneKeys)
    const wrong = [null, '', 'x', 'x'.repeat(43), row?.sha256 ?? '', `${key}x`]
    for (const given of wrong) expect((await post(given, png('a'))).status).toBe(401)
    await removePhoneKey(db, row?.id ?? '')
    const removed = await post(key, png('a'))
    expect([removed.status, await removed.text()]).toEqual([401, 'This key does not work. Make a new one in Relio, under Settings.'])
    expect(await stored()).toHaveLength(0)
  })
  it('gives nobody a key who does not pay tax, and drops keys with their person', async () => {
    const child = await addChild(db, { name: 'Sofia', birthDate: '2021-01-01', claimedBy: me })
    await expect(addPhoneKey(db, child.id)).rejects.toThrow(/no longer exists/)
    const key = await addPhoneKey(db, spouse)
    await db.delete(people)
    expect((await post(key, png('a'))).status).toBe(401)
  })
  it('cannot be shut out by a stranger sending wrong keys', async () => {
    const key = await addPhoneKey(db, me)
    const statuses = await Promise.all(Array.from({ length: 30 }, async () => (await post('x'.repeat(43), png('a'))).status))
    expect(new Set(statuses)).toEqual(new Set([401]))
    expect((await post(key, png('a'))).status).toBe(200)
  })
  it('refuses other files, files over 25 MB and nothing at all', async () => {
    const key = await addPhoneKey(db, me)
    const page = await post(key, Buffer.from('<html>'))
    expect([page.status, await page.text()]).toEqual([415, 'Choose a photo or PDF. Other files cannot be kept here.'])
    const large = png('', 25 * 1024 * 1024 - 7)
    expect((await post(key, large)).status).toBe(413)
    expect(await declare('/api/phone', 25 * 1024 * 1024 * 4 + 1, { 'relio-key': key })).toMatchObject({ status: 413, body: 'This file is larger than 25 MB.' })
    expect((await post(key, Buffer.alloc(0))).status).toBe(400)
    // The key is checked first, so nobody else can make the server hold a large file.
    expect((await declare('/api/phone', 20_000_000, {})).status).toBe(401)
    expect(await readdir(vault.dir).catch(() => [])).toEqual([])
  })
  it('counts the size itself when the phone does not say it', async () => {
    const key = await addPhoneKey(db, me)
    expect(await unannounced(key, [png('a'), Buffer.from('more')])).toEqual({ status: 200, body: 'Saved to Relio.' })
    expect(await unannounced(key, [png('b'), ...Array.from({ length: 26 }, () => Buffer.alloc(1024 * 1024))])).toEqual({ status: 413, body: 'This file is larger than 25 MB.' })
    expect(await stored()).toHaveLength(1)
  })
  it('hears a file that is far too large to the end, so the phone gets its answer', async () => {
    const key = await addPhoneKey(db, me)
    const chunks = [png('a'), ...Array.from({ length: 60 }, () => Buffer.alloc(1024 * 1024))]
    for (let i = 0; i < 3; i++) expect(await unannounced(key, chunks)).toEqual({ status: 413, body: 'This file is larger than 25 MB.' })
    expect((await post(key, Buffer.concat(chunks))).status).toBe(413)
    expect(await unannounced('x', chunks)).toEqual({ status: 401, body: 'This key does not work. Make a new one in Relio, under Settings.' })
    const signedOut = await fetch(`${origin}/share`, { method: 'POST', body: Buffer.concat(chunks), redirect: 'manual' })
    expect(signedOut.headers.get('location')).toBe('/login?shared=1')
  })
  it('stops listening to a file that never ends', async () => {
    let sent = 0
    const endless = Object.assign(Readable.from((function* () { while (sent < 1000) yield Buffer.alloc(++sent && 10) })()), { headers: {} })
    expect(await readLimited(endless, 100)).toBeNull()
    expect(sent).toBeLessThan(100)
    expect(await readLimited(Object.assign(Readable.from([]), { headers: { 'content-length': '401' } }), 100)).toBeNull()
  })
  it('answers in one sentence when the server fails', async () => {
    const key = await addPhoneKey(db, me)
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    brokenDb = true
    const response = await post(key, png('a'))
    expect([response.status, await response.text()]).toEqual([500, 'Relio could not save this. Try again.'])
    expect(JSON.stringify(quiet.mock.calls)).not.toContain('refused')
    quiet.mockRestore()
  })
  it('refuses a web page on another site that holds a key', async () => {
    const key = await addPhoneKey(db, me)
    expect((await post(key, png('a'), { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await post(key, png('a'), { origin: 'https://evil.example' })).status).toBe(403)
    expect(await stored()).toHaveLength(0)
  })
  it('opens no other door in the app', async () => {
    const key = await addPhoneKey(db, me)
    const routes = readdirSync('server/api', { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts')).map((file) => {
      const [, path = '', method = ''] = /^(.*)\.(get|post|put|patch|delete)\.ts$/.exec(file) ?? []
      return { method: method.toUpperCase(), path: `/api/${path.replace(/\/?index$/, '').replaceAll('[id]', me).replaceAll('[year]', '2026')}` }
    })
    expect(routes.length).toBeGreaterThan(50)
    const doors = [...routes, { method: 'GET', path: '/api/phone' }, { method: 'PUT', path: '/api/phone' }, { method: 'POST', path: '/api/phone/' }, { method: 'POST', path: '/api//phone' }, { method: 'POST', path: '/api/phone/x' }]
    const open: string[] = []
    for (const { method, path } of doors) {
      const response = await fetch(origin + path, { method, headers: { 'relio-key': key, 'authorization': `Bearer ${key}`, 'cookie': `session=${key}` } })
      if (response.status !== 401) open.push(`${method} ${path}`)
    }
    // Signing in has to be reachable signed out. Each of these checks its own proof, and none takes a phone key.
    // A link scanned from the screen has two doors of its own, and they tell a key that it is not one.
    expect(open.sort()).toEqual(['GET /api/auth/google', 'GET /api/auth/google/callback', 'GET /api/auth/ways', 'GET /api/health', 'POST /api/auth/passkey/options', 'POST /api/auth/passkey/verify', 'POST /api/from-phone', 'POST /api/from-phone/check', 'POST /api/login', 'POST /api/phone'])
    for (const path of ['/', '/records', '/share', '/settings']) expect((await fetch(origin + path, { redirect: 'manual', headers: { 'relio-key': key } })).status).toBe(302)
    expect((await share([['a.png', png('a')]], { 'cookie': '', 'relio-key': key })).to.pathname).toBe('/login')
  })
})

describe('installing', () => {
  it('has the icons and share address its manifest names, and needs no sign-in for them', async () => {
    const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'))
    expect(manifest).toMatchObject({ name: 'Relio', display: 'standalone', start_url: '/', share_target: { action: '/share', method: 'POST', enctype: 'multipart/form-data' } })
    const icons: { src: string, sizes: string }[] = [...manifest.icons, { src: '/apple-touch-icon.png', sizes: '180x180' }]
    for (const { src, sizes } of icons) {
      const file = readFileSync(`public${src}`)
      expect(`${file.readUInt32BE(16)}x${file.readUInt32BE(20)}`).toBe(sizes)
    }
    for (const path of ['/manifest.webmanifest', ...icons.map(i => i.src)]) expect((await fetch(origin + path)).status).toBe(200)
  })
})

describe('adding a file in the browser', () => {
  const add = (body: BodyInit, headers: Record<string, string> = {}) =>
    fetch(`${origin}/api/documents?person=${me}&year=2026`, { method: 'POST', body, headers: { 'cookie': session(), 'sec-fetch-site': 'same-origin', ...headers } })
  const form = (name: string, bytes: Buffer<ArrayBuffer>, field = 'file') => {
    const body = new FormData()
    body.append(field, new Blob([bytes]), name)
    return body
  }
  it('keeps the name and every byte', async () => {
    const bytes = png('Resit\r\n--', 300_000)
    expect((await add(form('Resit gym “Mac” 健身.png', bytes))).status).toBe(200)
    expect(await stored()).toMatchObject([{ fileName: 'Resit gym “Mac” 健身.png', sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }])
  })
  it('refuses a form with no file, or one that is broken', async () => {
    expect((await add(form('a.png', png('a'), 'other'))).status).toBe(400)
    expect((await add('--x\r\nnonsense', { 'content-type': 'multipart/form-data; boundary=x' })).status).toBe(400)
    expect(await stored()).toEqual([])
  })
  it('never uses the framework’s form reader, which can use up the server’s memory on one large file', () => {
    const server = new URL('../server/', import.meta.url)
    const using = readdirSync(server, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts') && /read(Multipart)?FormData\(/.test(readFileSync(new URL(f, server), 'utf8')))
    expect(using).toEqual([])
  })
})
