import { createHash, createHmac } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose'
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { Db } from '../db/client'
import { passkeys } from '../db/schema'
import { GOOGLE, finishGoogleSignIn, startGoogleSignIn } from '../server/services/google-sign-in'
import { sessionStands, signInStatus, waysIn } from '../server/services/sign-in'
import { oneTime } from '../server/utils/one-time'
import { signSession, verifySession } from '../server/utils/session'
import { attempt, signInAttempts, signInGuard } from '../server/utils/sign-in'
import { signInConfig } from '../server/utils/sign-in-config'
import type { GoogleOn } from '../server/utils/sign-in-config'
import { testDb } from './db'

const KEY = 'k'.repeat(44)
const SITE = 'https://relio.example'
const ENV = { PUBLIC_URL: SITE, GOOGLE_SIGNIN_CLIENT_ID: 'client-1', GOOGLE_SIGNIN_CLIENT_SECRET: 'secret-1', ALLOWED_EMAILS: 'Aina@Example.org, ben@example.org' }

let db: Db
beforeAll(async () => { db = await testDb() })

describe('with nothing set up', () => {
  it('offers the password and nothing else', async () => {
    const config = signInConfig({})
    expect(config).toEqual({ publicOrigin: null, problem: null, google: { state: 'off' }, passkeys: { state: 'off' } })
    expect(await waysIn(db, config)).toEqual({ google: null, passkeys: null })
  })
  it('signs a password session exactly as before', () => {
    const now = Date.UTC(2026, 11, 27)
    const token = signSession({ user: 'owner' }, KEY, now)
    const body = JSON.parse(Buffer.from(token.split('.')[0] ?? '', 'base64url').toString())
    expect(body).toEqual({ user: 'owner', iat: now / 1000, exp: now / 1000 + 30 * 24 * 60 * 60 })
    expect(verifySession(token, KEY, now)).toMatchObject({ user: 'owner', how: 'password', who: null })
  })
  it('keeps a password session whatever else is set up', async () => {
    const session = verifySession(signSession({ user: 'owner' }, KEY), KEY)
    expect(session && await sessionStands(db, signInConfig({}), session)).toBe(true)
    expect(session && await sessionStands(db, signInConfig(ENV), session)).toBe(true)
  })
})

describe('the public address', () => {
  it('gives Google its callback and passkeys their site', () => {
    const config = signInConfig({ ...ENV, PUBLIC_URL: 'https://relio.example/' })
    expect(config.publicOrigin).toBe(SITE)
    expect(config.google).toEqual({ state: 'on', clientId: 'client-1', clientSecret: 'secret-1', redirectUri: `${SITE}/api/auth/google/callback`, allowed: ['aina@example.org', 'ben@example.org'] })
    expect(config.passkeys).toEqual({ state: 'on', rpId: 'relio.example', origin: SITE })
  })
  it('keeps Google off, and says why, until everything it needs is there', () => {
    const problem = (env: Record<string, string>): string | false => {
      const { google } = signInConfig(env)
      return google.state === 'problem' && google.problem
    }
    expect(problem({ ...ENV, PUBLIC_URL: '' })).toContain('PUBLIC_URL is not set')
    expect(problem({ ...ENV, PUBLIC_URL: 'http://relio.example' })).toContain('https')
    expect(problem({ ...ENV, PUBLIC_URL: 'https://192.168.1.20' })).toContain('IP address')
    expect(problem({ ...ENV, PUBLIC_URL: 'https://relio' })).toContain('domain name')
    expect(problem({ ...ENV, GOOGLE_SIGNIN_CLIENT_SECRET: '' })).toContain('GOOGLE_SIGNIN_CLIENT_SECRET is not set')
    expect(problem({ ...ENV, ALLOWED_EMAILS: ' , ' })).toContain('ALLOWED_EMAILS is not set')
    expect(problem({ ...ENV, ALLOWED_EMAILS: 'aina@example.org, not-an-address' })).toContain('ALLOWED_EMAILS')
    expect(problem({ ALLOWED_EMAILS: 'aina@example.org' })).toContain('GOOGLE_SIGNIN_CLIENT_ID')
  })
  it('never shows a secret in a problem', () => {
    expect(JSON.stringify(signInConfig({ ...ENV, PUBLIC_URL: '' }))).not.toContain('secret-1')
  })
  it('leaves passkeys off on plain http, an IP address or an address that is not one', () => {
    for (const address of ['http://relio.example', 'https://192.168.1.20', 'https://[::1]:3000', 'http://127.0.0.1:3100', '']) expect(signInConfig({ PUBLIC_URL: address }).passkeys).toEqual({ state: 'off' })
    for (const address of ['relio.example', 'https://relio.example/app', 'ftp://relio.example', 'https://a:b@relio.example']) {
      const config = signInConfig({ PUBLIC_URL: address })
      expect(config.passkeys).toEqual({ state: 'off' })
      expect(config.publicOrigin).toBeNull()
      expect(config.problem).toContain('PUBLIC_URL')
    }
    expect(signInConfig({ PUBLIC_URL: 'https://relio.example:8443' }).passkeys).toEqual({ state: 'on', rpId: 'relio.example', origin: 'https://relio.example:8443' })
  })
})

describe('a session', () => {
  it('says who signed in and how', () => {
    const google = verifySession(signSession({ user: 'owner', how: 'google', who: 'aina@example.org' }, KEY), KEY)
    expect(google).toMatchObject({ user: 'owner', how: 'google', who: 'aina@example.org' })
    const passkey = verifySession(signSession({ user: 'owner', how: 'passkey', who: 'id-1' }, KEY), KEY)
    expect(passkey).toMatchObject({ how: 'passkey', who: 'id-1' })
  })
  it('is refused when it names a way in that does not exist, or nobody', () => {
    const body = (extra: object): string => Buffer.from(JSON.stringify({ user: 'owner', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 60, ...extra })).toString('base64url')
    // Signed properly, so only the contents are in question.
    const sign = (extra: object): string => `${body(extra)}.${hmac(body(extra))}`
    const forge = (extra: object): string => `${body(extra)}.${createHash('sha256').update(body(extra)).digest('base64url')}`
    expect(verifySession(sign({}), KEY)).not.toBeNull()
    expect(verifySession(sign({ how: 'magic' }), KEY)).toBeNull()
    expect(verifySession(sign({ how: 'google' }), KEY)).toBeNull()
    expect(verifySession(sign({ how: 'passkey', who: '' }), KEY)).toBeNull()
    expect(verifySession(forge({ how: 'google', who: 'aina@example.org' }), KEY)).toBeNull()
  })
  it('made with Google ends when its address leaves the list, and no other does', async () => {
    const session = (who: string) => verifySession(signSession({ user: 'owner', how: 'google', who }, KEY), KEY)
    const [aina, ben, owner] = [session('aina@example.org'), session('ben@example.org'), verifySession(signSession({ user: 'owner' }, KEY), KEY)]
    if (!aina || !ben || !owner) throw new Error('no session')
    const before = signInConfig(ENV)
    expect(await sessionStands(db, before, aina)).toBe(true)
    const after = signInConfig({ ...ENV, ALLOWED_EMAILS: 'ben@example.org' })
    expect(await sessionStands(db, after, aina)).toBe(false)
    expect(await sessionStands(db, after, ben)).toBe(true)
    expect(await sessionStands(db, after, owner)).toBe(true)
    // Turning Google off, or breaking its setup, ends them all.
    expect(await sessionStands(db, signInConfig({}), ben)).toBe(false)
    expect(await sessionStands(db, signInConfig({ ...ENV, PUBLIC_URL: '' }), ben)).toBe(false)
  })
  it('made with a passkey ends when that passkey is removed, and no other does', async () => {
    const add = async (name: string): Promise<string> => (await db.insert(passkeys).values({ name, credentialId: name, publicKey: 'x', counter: 0 }).returning())[0]?.id ?? ''
    const [laptop, phone] = [await add('Laptop'), await add('Phone')]
    const session = (who: string) => verifySession(signSession({ user: 'owner', how: 'passkey', who }, KEY), KEY)
    const [onLaptop, onPhone] = [session(laptop), session(phone)]
    if (!onLaptop || !onPhone) throw new Error('no session')
    const config = signInConfig(ENV)
    expect(await sessionStands(db, config, onLaptop)).toBe(true)
    await db.update(passkeys).set({ removedAt: new Date() })
    expect(await sessionStands(db, config, onLaptop)).toBe(false)
    await db.update(passkeys).set({ removedAt: null })
    await db.delete(passkeys).where(sqlId(laptop))
    expect(await sessionStands(db, config, onLaptop)).toBe(false)
    expect(await sessionStands(db, config, onPhone)).toBe(true)
    // A passkey made for another address is not one for this address.
    expect(await sessionStands(db, signInConfig({}), onPhone)).toBe(false)
    const notAnId = session('not-an-id')
    expect(notAnId && await sessionStands(db, config, notAnId)).toBe(false)
    await db.delete(passkeys)
  })
})

describe('a one-time ticket', () => {
  const Data = z.object({ n: z.number() })
  it('opens once, and only while it is fresh and untouched', () => {
    const tickets = oneTime(Data, 60)
    const ticket = tickets.seal({ n: 1 }, 0)
    expect(tickets.open(ticket, 1000)).toEqual({ n: 1 })
    expect(tickets.open(ticket, 2000)).toBeNull()
    expect(tickets.open(tickets.seal({ n: 2 }, 0), 60_000)).toBeNull()
    const [body, signature] = tickets.seal({ n: 3 }, 0).split('.')
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body ?? '', 'base64url').toString()), data: { n: 4 } })).toString('base64url')
    expect(tickets.open(`${forged}.${signature}`, 0)).toBeNull()
    expect(tickets.open(undefined, 0)).toBeNull()
    expect(tickets.open('nonsense', 0)).toBeNull()
  })
  it('is no use to another kind of ticket', () => {
    const [a, b] = [oneTime(Data, 60), oneTime(Data, 60)]
    expect(b.open(a.seal({ n: 1 }))).toBeNull()
  })
})

describe('sign in with Google', () => {
  const config = signInConfig(ENV).google as GoogleOn
  const NOW = new Date('2026-12-27T04:00:00Z')
  let signer: CryptoKey
  let stranger: CryptoKey
  let keys: ReturnType<typeof createLocalJWKSet>
  beforeAll(async () => {
    const pair = await generateKeyPair('RS256')
    signer = pair.privateKey
    stranger = (await generateKeyPair('RS256')).privateKey
    keys = createLocalJWKSet({ keys: [{ ...await exportJWK(pair.publicKey), kid: 'k1', alg: 'RS256', use: 'sig' }] })
  })

  interface Claims { iss?: string, aud?: string, nonce?: string, email?: string, email_verified?: boolean | string, exp?: number, key?: CryptoKey }
  /** Starts a sign-in, then answers as Google's token endpoint would. */
  function flow(...from: [unknown?]) {
    const started = startGoogleSignIn(config, from.length ? from[0] : '/year?y=2026', NOW)
    const url = new URL(started.url)
    const nonce = url.searchParams.get('nonce') ?? ''
    const state = url.searchParams.get('state') ?? ''
    const asked: { url: string, body: URLSearchParams }[] = []
    const token = (claims: Claims = {}): Promise<string> => new SignJWT({ nonce: claims.nonce ?? nonce, email: claims.email ?? 'Aina@example.org', email_verified: claims.email_verified ?? true })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setSubject('1').setIssuer(claims.iss ?? 'https://accounts.google.com').setAudience(claims.aud ?? 'client-1')
      .setIssuedAt(Math.floor(NOW.getTime() / 1000)).setExpirationTime(claims.exp ?? Math.floor(NOW.getTime() / 1000) + 3600).sign(claims.key ?? signer)
    const finish = (claims: Claims = {}, query: Record<string, string> = { code: 'code-1', state }, reply?: () => Response) => finishGoogleSignIn({
      config, query, cookie: started.cookie, keys, now: NOW,
      exchange: async (address, init) => {
        asked.push({ url: String(address), body: new URLSearchParams(String(init?.body)) })
        return reply ? reply() : Response.json({ id_token: await token(claims), access_token: 'unused' })
      },
    })
    return { started, url, state, finish, asked }
  }

  it('sends the browser to Google with a state, a nonce and a PKCE challenge', () => {
    const { url, started } = flow()
    expect(`${url.origin}${url.pathname}`).toBe(GOOGLE.authorize)
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: 'client-1', redirect_uri: `${SITE}/api/auth/google/callback`, response_type: 'code', scope: 'openid email', code_challenge_method: 'S256' })
    for (const name of ['state', 'nonce', 'code_challenge']) expect(url.searchParams.get(name)?.length).toBeGreaterThanOrEqual(43)
    expect(started.cookie).not.toContain(url.searchParams.get('state'))
    expect(url.href).not.toContain('secret-1')
  })
  it('signs in an address on the list and returns to where it started', async () => {
    const { finish, asked, url } = flow()
    expect(await finish()).toEqual({ ok: true, email: 'aina@example.org', returnTo: `${SITE}/year?y=2026` })
    expect(asked).toHaveLength(1)
    expect(asked[0]?.url).toBe(GOOGLE.token)
    const sent = Object.fromEntries(asked[0]?.body ?? [])
    expect(sent).toMatchObject({ grant_type: 'authorization_code', code: 'code-1', client_id: 'client-1', client_secret: 'secret-1', redirect_uri: `${SITE}/api/auth/google/callback` })
    expect(createHash('sha256').update(sent.code_verifier ?? '').digest('base64url')).toBe(url.searchParams.get('code_challenge'))
  })
  it('refuses an address that is not on the list, or not verified', async () => {
    expect(await flow().finish({ email: 'eve@example.org' })).toEqual({ ok: false, problem: 'not-allowed' })
    expect(await flow().finish({ email_verified: false })).toEqual({ ok: false, problem: 'not-allowed' })
    expect(await flow().finish({ email_verified: 'true' })).toEqual({ ok: false, problem: 'not-allowed' })
  })
  it('refuses a token for another app, from another issuer, with another nonce, expired, or signed by someone else', async () => {
    for (const claims of [{ aud: 'client-2' }, { iss: 'https://accounts.example.org' }, { nonce: 'other' }, { exp: Math.floor(NOW.getTime() / 1000) - 600 }, { key: stranger }]) {
      expect(await flow().finish(claims), JSON.stringify(Object.keys(claims))).toEqual({ ok: false, problem: 'failed' })
    }
    expect(await flow().finish({ iss: 'accounts.google.com' })).toMatchObject({ ok: true })
  })
  it('refuses a state that was used before, changed, missing or from another sign-in', async () => {
    const first = flow()
    expect(await first.finish()).toMatchObject({ ok: true })
    expect(await first.finish()).toEqual({ ok: false, problem: 'expired' })
    expect(first.asked).toHaveLength(1)

    const second = flow()
    expect(await second.finish({}, { code: 'code-1', state: first.state })).toEqual({ ok: false, problem: 'expired' })
    // The wrong state used the ticket up.
    expect(await second.finish()).toEqual({ ok: false, problem: 'expired' })
    expect(second.asked).toHaveLength(0)

    const third = flow()
    const [body, signature] = third.started.cookie.split('.')
    const changed = Buffer.from((Buffer.from(body ?? '', 'base64url').toString()).replace('/year', '/rule')).toString('base64url')
    for (const cookie of [`${changed}.${signature}`, `${body}.${'A'.repeat(signature?.length ?? 0)}`, undefined, '']) {
      expect(await finishGoogleSignIn({ config, query: { code: 'c', state: third.state }, cookie, keys, now: NOW, exchange: () => { throw new Error('not reached') } })).toEqual({ ok: false, problem: 'expired' })
    }
    expect(await flow().finish({}, { code: 'code-1' })).toEqual({ ok: false, problem: 'expired' })
    const late = flow()
    expect(await finishGoogleSignIn({ config, query: { code: 'c', state: late.state }, cookie: late.started.cookie, keys, now: new Date(NOW.getTime() + 10 * 60 * 1000), exchange: () => { throw new Error('not reached') } })).toEqual({ ok: false, problem: 'expired' })
  })
  it('only returns to a page on this site', async () => {
    for (const bad of ['https://evil.example/', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/login', undefined, ['/a']]) {
      expect(await flow(bad).finish()).toEqual({ ok: true, email: 'aina@example.org', returnTo: `${SITE}/` })
    }
  })
  it('says so when Google reports a problem or the person cancels', async () => {
    const cancelled = flow()
    expect(await cancelled.finish({}, { error: 'access_denied', state: cancelled.state })).toEqual({ ok: false, problem: 'cancelled' })
    expect(cancelled.asked).toHaveLength(0)
    const other = flow()
    expect(await other.finish({}, { error: 'server_error', state: other.state })).toEqual({ ok: false, problem: 'failed' })
    expect(await flow().finish({}, undefined, () => Response.json({ error: 'invalid_grant' }, { status: 400 }))).toEqual({ ok: false, problem: 'failed' })
    expect(await flow().finish({}, undefined, () => new Response('<html>', { status: 502 }))).toEqual({ ok: false, problem: 'failed' })
    expect(await flow().finish({}, undefined, () => Response.json({ access_token: 'only' }))).toEqual({ ok: false, problem: 'failed' })
    expect(await flow().finish({}, undefined, () => { throw new Error('offline') })).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('too many attempts', () => {
  it('are stopped on every way in, and one budget covers them all', async () => {
    const attempts = signInAttempts()
    const wrong = async () => ({ ok: false as const, problem: 'failed' as const })
    for (let i = 0; i < 6; i++) expect(await attempt(attempts, 'a', wrong)).toEqual({ ok: false, problem: 'failed' })
    process.env.NUXT_APP_PASSWORD = 'correct horse battery'
    const guess = signInGuard(attempts)
    for (let i = 0; i < 4; i++) expect(guess('a', 'wrong').state).toBe('wrong')
    expect(guess('a', 'correct horse battery').state).toBe('blocked')
    expect(await attempt(attempts, 'a', async () => ({ ok: true as const }))).toMatchObject({ ok: false, problem: 'blocked' })
    expect(await attempt(attempts, 'b', async () => ({ ok: true as const }))).toEqual({ ok: true })
    delete process.env.NUXT_APP_PASSWORD
  })
  it('counts attempts sent all at once', async () => {
    const attempts = signInAttempts()
    let ran = 0
    const results = await Promise.all(Array.from({ length: 50 }, () => attempt(attempts, 'a', async () => {
      ran += 1
      await new Promise(done => setTimeout(done, 5))
      return { ok: false as const, problem: 'failed' as const }
    })))
    expect(ran).toBe(10)
    expect(results.filter(r => !r.ok && r.problem === 'blocked')).toHaveLength(40)
  })
  it('forgets the count after a good sign-in', async () => {
    const attempts = signInAttempts()
    for (let i = 0; i < 9; i++) await attempt(attempts, 'a', async () => ({ ok: false as const, problem: 'failed' as const }))
    expect(await attempt(attempts, 'a', async () => ({ ok: true as const }))).toEqual({ ok: true })
    for (let i = 0; i < 9; i++) expect(await attempt(attempts, 'a', async () => ({ ok: false as const, problem: 'failed' as const }))).toMatchObject({ problem: 'failed' })
  })
})

describe('what Settings shows', () => {
  it('names the ways in, the allowed addresses and no secret', async () => {
    const session = verifySession(signSession({ user: 'owner', how: 'google', who: 'aina@example.org' }, KEY), KEY)
    if (!session) throw new Error('no session')
    const status = await signInStatus(db, signInConfig(ENV), session)
    expect(status).toEqual({
      signedIn: { how: 'google', who: 'aina@example.org' },
      google: { state: 'on', allowed: ['aina@example.org', 'ben@example.org'], problem: null },
      passkeys: { address: SITE, problem: null },
    })
    expect(JSON.stringify(status)).not.toContain('secret-1')
    expect(JSON.stringify(status)).not.toContain('client-1')
    const owner = verifySession(signSession({ user: 'owner' }, KEY), KEY)
    expect(owner && await signInStatus(db, signInConfig({}), owner)).toEqual({ signedIn: { how: 'password', who: null }, google: { state: 'off', allowed: [], problem: null }, passkeys: { address: null, problem: null } })
    expect(owner && (await signInStatus(db, signInConfig({ ...ENV, PUBLIC_URL: 'http://relio.example' }), owner)).google).toMatchObject({ state: 'problem', allowed: ['aina@example.org', 'ben@example.org'] })
  })
  it('offers Google at the public address, and a passkey only once there is one', async () => {
    const config = signInConfig(ENV)
    expect(await waysIn(db, config)).toEqual({ google: `${SITE}/api/auth/google`, passkeys: null })
    await db.insert(passkeys).values({ name: 'Laptop', credentialId: 'c1', publicKey: 'x', counter: 0 })
    expect(await waysIn(db, config)).toEqual({ google: `${SITE}/api/auth/google`, passkeys: SITE })
    await db.update(passkeys).set({ removedAt: new Date() })
    expect(await waysIn(db, config)).toEqual({ google: `${SITE}/api/auth/google`, passkeys: null })
    await db.delete(passkeys)
  })
})

function hmac(text: string): string {
  return createHmac('sha256', KEY).update(text).digest('base64url')
}
function sqlId(id: string) {
  return eq(passkeys.id, id)
}
