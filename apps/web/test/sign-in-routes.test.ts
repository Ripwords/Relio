import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import * as h3 from 'h3'
import { SignJWT, exportJWK, generateKeyPair } from 'jose'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../db/client'
import { GOOGLE } from '../server/services/google-sign-in'
import * as input from '../server/utils/input'
import { sessionKey } from '../server/utils/secrets'
import * as sessionCookie from '../server/utils/session-cookie'
import { attempts } from '../server/utils/sign-in'
import { authenticator } from './authenticator'
import { emptyTables, testDb } from './db'

const SITE = 'https://relio.example'
const PASSWORD = 'correct horse battery'
const GOOGLE_ENV = { PUBLIC_URL: SITE, GOOGLE_SIGNIN_CLIENT_ID: 'client-1', GOOGLE_SIGNIN_CLIENT_SECRET: 'secret-1', ALLOWED_EMAILS: 'aina@example.org,ben@example.org' }
let db: Db
let server: Server
let origin: string
/** What the pretend Google says about whoever is signing in. */
let google: { email: string, verified: boolean, nonce?: string, down?: boolean }
let signer: CryptoKey
const realFetch = globalThis.fetch

vi.mock('../db/client', () => ({ getDb: () => db }))

beforeAll(async () => {
  db = await testDb()
  vi.stubEnv('NUXT_APP_PASSWORD', PASSWORD)
  vi.stubEnv('NUXT_SESSION_SECRET', 's'.repeat(40))
  // The routes use what Nitro puts in scope for them.
  for (const [name, value] of Object.entries({ ...h3, ...input, ...sessionCookie, sessionKey, useRuntimeConfig: () => ({ sessionCookieSecure: '' }) })) vi.stubGlobal(name, value)
  const pair = await generateKeyPair('RS256')
  signer = pair.privateKey
  const jwks = { keys: [{ ...await exportJWK(pair.publicKey), kid: 'k1', alg: 'RS256', use: 'sig' }] }
  let lastNonce = ''
  // Google's two addresses answer from here. Everything else goes where it was going.
  vi.stubGlobal('fetch', async (address: string | URL | Request, init?: RequestInit) => {
    const url = address instanceof Request ? address.url : String(address)
    if (url === GOOGLE.keys) return Response.json(jwks)
    if (url !== GOOGLE.token) return realFetch(address, init)
    if (google.down) return new Response('unavailable', { status: 503 })
    const now = Math.floor(Date.now() / 1000)
    const token = await new SignJWT({ nonce: google.nonce ?? lastNonce, email: google.email, email_verified: google.verified })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setSubject('1').setIssuer('https://accounts.google.com').setAudience('client-1').setIssuedAt(now).setExpirationTime(now + 3600).sign(signer)
    return Response.json({ id_token: token })
  })
  noteNonce = (nonce) => { lastNonce = nonce }

  const router = h3.createRouter()
    .post('/api/login', (await import('../server/api/login.post')).default)
    .post('/api/logout', (await import('../server/api/logout.post')).default)
    .get('/api/auth/ways', (await import('../server/api/auth/ways.get')).default)
    .get('/api/auth/google', (await import('../server/api/auth/google/index.get')).default)
    .get('/api/auth/google/callback', (await import('../server/api/auth/google/callback.get')).default)
    .post('/api/auth/passkey/options', (await import('../server/api/auth/passkey/options.post')).default)
    .post('/api/auth/passkey/verify', (await import('../server/api/auth/passkey/verify.post')).default)
    .get('/api/sign-in', (await import('../server/api/sign-in.get')).default)
    .get('/api/passkeys', (await import('../server/api/passkeys/index.get')).default)
    .post('/api/passkeys', (await import('../server/api/passkeys/index.post')).default)
    .post('/api/passkeys/options', (await import('../server/api/passkeys/options.post')).default)
    .delete('/api/passkeys/:id', (await import('../server/api/passkeys/[id]/index.delete')).default)
    .post('/api/passkeys/:id/restore', (await import('../server/api/passkeys/[id]/restore.post')).default)
    .use('/**', h3.defineEventHandler(() => 'let in'))
  const app = h3.createApp().use((await import('../server/middleware/auth')).default).use(router)
  server = createServer(h3.toNodeListener(app))
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
let noteNonce: (nonce: string) => void
beforeEach(async () => {
  await emptyTables(db)
  attempts.reset('127.0.0.1')
  google = { email: 'aina@example.org', verified: true }
  for (const name of Object.keys(GOOGLE_ENV)) vi.stubEnv(name, '')
})
afterAll(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await new Promise((done) => { server.close(done) })
})

/** A browser that keeps its cookies, as far as these routes need one. */
function browser() {
  const jar = new Map<string, string>()
  const attributes = new Map<string, string>()
  async function call(method: string, path: string, body?: unknown) {
    const response = await realFetch(origin + path, {
      method, redirect: 'manual',
      headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    for (const line of response.headers.getSetCookie()) {
      const [pair = '', ...rest] = line.split('; ')
      const [name = '', value = ''] = pair.split('=')
      if (value && !/Max-Age=0/i.test(line)) jar.set(name, value)
      else jar.delete(name)
      attributes.set(name, rest.join('; '))
    }
    const text = await response.text()
    return { status: response.status, to: response.headers.get('location'), text, json: (): unknown => JSON.parse(text), retryAfter: response.headers.get('retry-after') }
  }
  return {
    jar, attributes,
    get: (path: string) => call('GET', path),
    post: (path: string, body?: unknown) => call('POST', path, body),
    delete: (path: string) => call('DELETE', path),
    signedIn: async () => (await call('GET', '/api/anything')).status === 200,
    /** Goes to Google and comes back, as the browser would after the person chose an account. */
    async viaGoogle(returnTo = '', answer?: (state: string) => string) {
      const start = await call('GET', `/api/auth/google${returnTo}`)
      const asked = new URL(start.to ?? '')
      noteNonce(asked.searchParams.get('nonce') ?? '')
      const state = asked.searchParams.get('state') ?? ''
      return { asked, back: await call('GET', `/api/auth/google/callback?${answer ? answer(state) : `code=abc&state=${state}`}`), state }
    },
  }
}
const sessionBody = (b: ReturnType<typeof browser>): unknown => JSON.parse(Buffer.from((b.jar.get('session') ?? '').split('.')[0] ?? '', 'base64url').toString())

describe('an install with nothing set up', () => {
  it('signs in with the password exactly as before, and offers nothing else', async () => {
    const b = browser()
    expect((await b.get('/api/auth/ways')).json()).toEqual({ google: null, passkeys: null })
    expect(await b.signedIn()).toBe(false)
    expect((await b.get('/year?y=2026')).to).toBe('/login?redirect=%2Fyear%3Fy%3D2026')
    const wrong = await b.post('/api/login', { password: 'wrong' })
    expect([wrong.status, wrong.json()]).toMatchObject([401, { statusMessage: 'That password is not right.' }])
    const right = await b.post('/api/login', { password: PASSWORD })
    expect([right.status, right.json()]).toEqual([200, { ok: true }])
    expect(b.attributes.get('session')).toBe('Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax')
    expect(Object.keys(sessionBody(b) as object)).toEqual(['user', 'iat', 'exp'])
    expect(await b.signedIn()).toBe(true)
    expect((await b.get('/api/sign-in')).json()).toEqual({ signedIn: { how: 'password', who: null }, google: { state: 'off', allowed: [], problem: null }, passkeys: { address: null, problem: null } })
    expect((await b.post('/api/logout')).json()).toEqual({ ok: true })
    expect(await b.signedIn()).toBe(false)
  })
  it('has no Google or passkey door to try', async () => {
    const b = browser()
    expect((await b.get('/api/auth/google')).to).toBe('/login?problem=google-off')
    expect((await b.get('/api/auth/google/callback?code=a&state=b')).to).toBe('/login?problem=google-off')
    expect((await b.post('/api/auth/passkey/options')).status).toBe(409)
    expect((await b.post('/api/auth/passkey/verify', { id: 'x' })).status).toBe(409)
    expect(await b.signedIn()).toBe(false)
    await b.post('/api/login', { password: PASSWORD })
    expect((await b.post('/api/passkeys/options')).json()).toMatchObject({ statusMessage: 'Passkeys need Relio to be opened at an https address.' })
  })
  it('still blocks after ten wrong passwords', async () => {
    const b = browser()
    for (let i = 0; i < 10; i++) expect((await b.post('/api/login', { password: 'wrong' })).status).toBe(401)
    const blocked = await b.post('/api/login', { password: PASSWORD })
    expect([blocked.status, blocked.json()]).toMatchObject([429, { statusMessage: 'Too many attempts. Try again in 15 minutes.' }])
    expect(Number(blocked.retryAfter)).toBeGreaterThan(0)
  })
})

describe('sign in with Google, through the routes', () => {
  beforeEach(() => { for (const [name, value] of Object.entries(GOOGLE_ENV)) vi.stubEnv(name, value) })

  it('goes to Google and comes back signed in, to the page first asked for', async () => {
    const b = browser()
    expect((await b.get('/api/auth/ways')).json()).toEqual({ google: `${SITE}/api/auth/google`, passkeys: null })
    const { asked, back } = await b.viaGoogle('?redirect=%2Fyear%3Fy%3D2026')
    expect(asked.origin).toBe('https://accounts.google.com')
    expect(asked.searchParams.get('redirect_uri')).toBe(`${SITE}/api/auth/google/callback`)
    expect(b.attributes.get('google_signin')).toBe('Max-Age=0; Path=/api/auth/google')
    expect([back.status, back.to]).toEqual([302, `${SITE}/year?y=2026`])
    expect(sessionBody(b)).toMatchObject({ user: 'owner', how: 'google', who: 'aina@example.org' })
    expect(await b.signedIn()).toBe(true)
    expect((await b.get('/api/sign-in')).json()).toMatchObject({ signedIn: { how: 'google', who: 'aina@example.org' }, google: { state: 'on', allowed: ['aina@example.org', 'ben@example.org'] } })
    expect((await b.get('/api/sign-in')).text).not.toContain('secret-1')
  })
  it('keeps the ticket in a cookie that scripts cannot read and only these routes are sent', async () => {
    const b = browser()
    await b.get('/api/auth/google')
    expect(b.attributes.get('google_signin')).toBe('Max-Age=600; Path=/api/auth/google; HttpOnly; SameSite=Lax')
  })
  it('turns away everyone else with one plain reason and no session', async () => {
    const tries: [Partial<typeof google>, string][] = [[{ email: 'eve@example.org' }, 'not-allowed'], [{ verified: false }, 'not-allowed'], [{ nonce: 'other' }, 'failed'], [{ down: true }, 'failed']]
    for (const [answer, problem] of tries) {
      google = { email: 'aina@example.org', verified: true, ...answer }
      const b = browser()
      expect((await b.viaGoogle()).back.to, problem).toBe(`/login?problem=${problem}`)
      expect(b.jar.has('session')).toBe(false)
      expect(await b.signedIn()).toBe(false)
    }
    google = { email: 'aina@example.org', verified: true }
    const b = browser()
    expect((await b.viaGoogle('', state => `error=access_denied&state=${state}`)).back.to).toBe('/login?problem=cancelled')
    expect((await b.viaGoogle('?redirect=https%3A%2F%2Fevil.example%2F')).back.to).toBe(`${SITE}/`)
  })
  it('refuses a callback sent twice, one with no cookie, and one with another sign-in’s state', async () => {
    const b = browser()
    const first = await b.viaGoogle()
    expect(first.back.to).toBe(`${SITE}/`)
    const stranger = browser()
    expect((await stranger.get(`/api/auth/google/callback?code=abc&state=${first.state}`)).to).toBe('/login?problem=expired')
    const other = browser()
    await other.get('/api/auth/google')
    expect((await other.get(`/api/auth/google/callback?code=abc&state=${first.state}`)).to).toBe('/login?problem=expired')
    expect(await other.signedIn()).toBe(false)
  })
  it('signs one address out when it leaves the list, and nobody else', async () => {
    const [aina, ben, owner] = [browser(), browser(), browser()]
    await aina.viaGoogle()
    google.email = 'ben@example.org'
    await ben.viaGoogle()
    await owner.post('/api/login', { password: PASSWORD })
    expect([await aina.signedIn(), await ben.signedIn(), await owner.signedIn()]).toEqual([true, true, true])
    vi.stubEnv('ALLOWED_EMAILS', 'ben@example.org')
    expect([await aina.signedIn(), await ben.signedIn(), await owner.signedIn()]).toEqual([false, true, true])
    expect((await aina.get('/records')).to).toBe('/login?redirect=%2Frecords')
    vi.stubEnv('GOOGLE_SIGNIN_CLIENT_SECRET', '')
    expect([await ben.signedIn(), await owner.signedIn()]).toEqual([false, true])
  })
  it('stops after ten failed callbacks, and the password waits with it', async () => {
    google.email = 'eve@example.org'
    const b = browser()
    for (let i = 0; i < 10; i++) expect((await b.viaGoogle()).back.to).toBe('/login?problem=not-allowed')
    google.email = 'aina@example.org'
    expect((await b.viaGoogle()).back.to).toBe('/login?problem=blocked')
    expect((await b.post('/api/login', { password: PASSWORD })).status).toBe(429)
  })
})

describe('passkeys, through the routes', () => {
  beforeEach(() => { vi.stubEnv('PUBLIC_URL', SITE) })
  interface Listed { id: string, name: string, current: boolean }
  const list = async (b: ReturnType<typeof browser>): Promise<Listed[]> => (await b.get('/api/passkeys')).json() as Listed[]

  async function withPasskey(name = 'Laptop') {
    const owner = browser()
    await owner.post('/api/login', { password: PASSWORD })
    const device = authenticator(SITE)
    const options = (await owner.post('/api/passkeys/options')).json() as Parameters<typeof device.create>[0]
    const added = await owner.post('/api/passkeys', { name, response: device.create(options) })
    expect(added.status).toBe(200)
    return { owner, device, id: (added.json() as Listed).id }
  }
  async function signIn(device: ReturnType<typeof authenticator>, b = browser(), o: Parameters<ReturnType<typeof authenticator>['get']>[1] = {}) {
    const options = (await b.post('/api/auth/passkey/options')).json() as Parameters<typeof device.get>[0]
    return { b, result: await b.post('/api/auth/passkey/verify', device.get(options, o)) }
  }

  it('cannot be added signed out', async () => {
    const b = browser()
    expect((await b.post('/api/passkeys/options')).status).toBe(401)
    expect((await b.post('/api/passkeys', { name: 'Laptop', response: {} })).status).toBe(401)
    expect((await b.get('/api/passkeys')).status).toBe(401)
  })
  it('is added in Settings, then signs in and says so', async () => {
    const { owner, device, id } = await withPasskey()
    expect(owner.attributes.get('passkey_add')).toBe('Max-Age=0; Path=/api/passkeys')
    expect(await list(owner)).toMatchObject([{ id, name: 'Laptop', current: false }])
    expect((await browser().get('/api/auth/ways')).json()).toEqual({ google: null, passkeys: SITE })

    const { b, result } = await signIn(device)
    expect([result.status, result.json()]).toEqual([200, { ok: true }])
    expect(sessionBody(b)).toMatchObject({ user: 'owner', how: 'passkey', who: id })
    expect(await list(b)).toMatchObject([{ id, current: true }])
    expect((await b.get('/api/sign-in')).json()).toMatchObject({ signedIn: { how: 'passkey', who: 'Laptop' }, passkeys: { address: SITE } })
  })
  it('keeps the challenge in a cookie that scripts cannot read and only these routes are sent', async () => {
    const b = browser()
    await b.post('/api/auth/passkey/options')
    expect(b.attributes.get('passkey_use')).toBe('Max-Age=300; Path=/api/auth/passkey; HttpOnly; SameSite=Lax')
  })
  it('says what to do when a passkey is unknown, for another site, or answered twice', async () => {
    const { device } = await withPasskey()
    expect((await signIn(authenticator(SITE))).result.json()).toMatchObject({ statusCode: 401, statusMessage: 'This passkey is not set up here. Sign in with the password.' })
    expect((await signIn(device, browser(), { origin: 'https://evil.example' })).result.json()).toMatchObject({ statusCode: 401, statusMessage: 'That passkey did not work. Try again, or use the password.' })
    const b = browser()
    const options = (await b.post('/api/auth/passkey/options')).json() as Parameters<typeof device.get>[0]
    const answer = device.get(options)
    const ticket = b.jar.get('passkey_use') ?? ''
    expect((await b.post('/api/auth/passkey/verify', answer)).status).toBe(200)
    const thief = browser()
    thief.jar.set('passkey_use', ticket)
    expect((await thief.post('/api/auth/passkey/verify', answer)).json()).toMatchObject({ statusCode: 401, statusMessage: 'That took too long. Try again.' })
    expect(await thief.signedIn()).toBe(false)
  })
  it('signs out only the sessions of the passkey that was removed, until it is put back', async () => {
    const laptop = await withPasskey('Laptop')
    const phone = await withPasskey('Phone')
    const onLaptop = (await signIn(laptop.device)).b
    const onPhone = (await signIn(phone.device)).b
    expect((await laptop.owner.delete(`/api/passkeys/${laptop.id}`)).json()).toEqual({ ok: true, signedOut: false })
    expect([await onLaptop.signedIn(), await onPhone.signedIn(), await laptop.owner.signedIn()]).toEqual([false, true, true])
    expect((await signIn(laptop.device)).result.status).toBe(401)
    expect((await laptop.owner.post(`/api/passkeys/${laptop.id}/restore`)).json()).toEqual({ ok: true })
    expect(await onLaptop.signedIn()).toBe(true)

    expect((await onPhone.delete(`/api/passkeys/${phone.id}`)).json()).toEqual({ ok: true, signedOut: true })
    expect(onPhone.jar.has('session')).toBe(false)
    expect([await onPhone.signedIn(), await onLaptop.signedIn()]).toEqual([false, true])
  })
  it('stops after ten failed tries, and the password waits with it', async () => {
    await withPasskey()
    const stranger = authenticator(SITE)
    for (let i = 0; i < 10; i++) expect((await signIn(stranger)).result.status).toBe(401)
    const blocked = (await signIn(stranger)).result
    expect([blocked.status, blocked.json()]).toMatchObject([429, { statusMessage: 'Too many attempts. Try again in 15 minutes.' }])
    expect(Number(blocked.retryAfter)).toBeGreaterThan(0)
    expect((await browser().post('/api/login', { password: PASSWORD })).status).toBe(429)
  })
  it('is not offered, and its sessions end, once the address is plain http or a number', async () => {
    const { device } = await withPasskey()
    const { b } = await signIn(device)
    for (const address of ['http://relio.example', 'https://192.168.1.20', '']) {
      vi.stubEnv('PUBLIC_URL', address)
      expect((await browser().get('/api/auth/ways')).json()).toEqual({ google: null, passkeys: null })
      expect((await browser().post('/api/auth/passkey/options')).status).toBe(409)
      expect(await b.signedIn()).toBe(false)
    }
  })
})
