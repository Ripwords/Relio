import { DrizzleQueryError } from 'drizzle-orm/errors'
import { createError } from 'h3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decryptBytes, decryptText, encryptBytes, encryptText } from '../server/utils/encryption'
import { describeError } from '../server/utils/describe-error'
import { createLoginLimiter } from '../server/utils/login-rate-limit'
import { sameSite } from '../server/utils/same-site'
import { signInGuard } from '../server/utils/sign-in'
import { safeRedirect } from '../app/utils/safe-redirect'
import { appPassword, samePassword, secretProblems, sessionKey } from '../server/utils/secrets'
import { SESSION_TTL_S, cookieSecure, signSession, verifySession } from '../server/utils/session'

const KEY = 'k'.repeat(44)

describe('encryption', () => {
  it('returns the same bytes and never stores them in the clear', () => {
    const original = Buffer.from('Klinik Contoh RM120.00')
    const stored = encryptBytes(original, KEY)
    expect(stored.includes(original)).toBe(false)
    expect(decryptBytes(stored, KEY).equals(original)).toBe(true)
    expect(encryptBytes(original, KEY).equals(stored)).toBe(false)
    expect(decryptText(encryptText('陈 Räu', KEY), KEY)).toBe('陈 Räu')
  })
  it('refuses changed bytes, cut bytes and the wrong key', () => {
    const stored = encryptBytes(Buffer.from('hello'), KEY)
    const changed = Buffer.from(stored)
    changed[changed.length - 1]! ^= 1
    expect(() => decryptBytes(changed, KEY)).toThrow()
    expect(() => decryptBytes(stored.subarray(0, 20), KEY)).toThrow('truncated')
    expect(() => decryptBytes(stored, 'x'.repeat(44))).toThrow()
  })
})

describe('session', () => {
  it('accepts its own token until it expires, and no other', () => {
    const now = Date.UTC(2026, 11, 25)
    const token = signSession({ user: 'owner' }, KEY, now)
    expect(verifySession(token, KEY, now)?.user).toBe('owner')
    expect(verifySession(token, KEY, now + SESSION_TTL_S * 1000)).toBeNull()
    expect(verifySession(token, 'other', now)).toBeNull()
    expect(verifySession(`${token}x`, KEY, now)).toBeNull()
    expect(verifySession('nonsense', KEY, now)).toBeNull()
  })
  it('marks the cookie secure over HTTPS', () => {
    expect(cookieSecure('', 'https')).toBe(true)
    expect(cookieSecure('', 'http')).toBe(false)
  })
})

describe('sign-in', () => {
  it('blocks after repeated failures and lets go when the window ends', () => {
    const limiter = createLoginLimiter({ max: 2, windowMs: 1000 })
    limiter.fail('a', 0)
    expect(limiter.retryAfterS('a', 1)).toBeNull()
    limiter.fail('a', 1)
    expect(limiter.retryAfterS('a', 2)).toBe(1)
    expect(limiter.retryAfterS('b', 2)).toBeNull()
    expect(limiter.retryAfterS('a', 1000)).toBeNull()
  })
  it('compares passwords, and an unset one never matches', () => {
    expect(samePassword('correct horse', 'correct horse')).toBe(true)
    expect(samePassword('correct', 'correct horse')).toBe(false)
    expect(samePassword('', '')).toBe(false)
  })
  it('only returns to a page on this site', () => {
    const site = 'https://relio.example'
    expect(safeRedirect('/year?y=2026#a', site)).toBe(`${site}/year?y=2026#a`)
    for (const bad of ['//evil.example', '/\\evil.example', '/\t/evil.example', '/\n\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/login', undefined, ['/a']]) {
      expect(safeRedirect(bad, site)).toBe(`${site}/`)
    }
    expect(new URL(safeRedirect('/.//evil.example', site)).origin).toBe(site)
  })
  it('counts guesses sent all at once', async () => {
    vi.stubEnv('NUXT_APP_PASSWORD', 'correct horse battery')
    const guess = signInGuard()
    const results = await Promise.all(Array.from({ length: 50 }, async () => guess('a', 'wrong')))
    expect(results.filter(r => r.state === 'wrong')).toHaveLength(10)
    expect(guess('a', 'correct horse battery').state).toBe('blocked')
    expect(guess('b', 'correct horse battery').state).toBe('ok')
    vi.unstubAllEnvs()
  })
  it('refuses changes sent from another site', () => {
    const from = (headers: Record<string, string>) => sameSite({ host: 'relio.lan:3000', ...headers })
    expect(from({ 'sec-fetch-site': 'same-origin' })).toBe(true)
    expect(from({ 'sec-fetch-site': 'same-site', 'origin': 'https://relio.lan:3000' })).toBe(false)
    expect(from({ origin: 'http://relio.lan:3000' })).toBe(true)
    expect(from({ origin: 'http://relio.lan:8080' })).toBe(false)
    expect(from({ origin: 'null' })).toBe(false)
    expect(from({ 'origin': 'https://tax.example', 'x-forwarded-host': 'tax.example' })).toBe(true)
    expect(from({})).toBe(true)
  })
  it('refuses missing, example and short secrets', () => {
    expect(secretProblems({})).toHaveLength(3)
    expect(secretProblems({ NUXT_APP_PASSWORD: 'change-me-please', NUXT_SESSION_SECRET: 'short', ENCRYPTION_KEY: KEY })).toHaveLength(2)
    expect(secretProblems({ NUXT_APP_PASSWORD: 'long enough pw', NUXT_SESSION_SECRET: KEY, ENCRYPTION_KEY: KEY })).toEqual([])
  })
})

describe('secrets from the environment', () => {
  afterEach(() => vi.unstubAllEnvs())
  it('stay text, even when they look like a number', () => {
    vi.stubEnv('NUXT_APP_PASSWORD', '0123456789012345678901')
    vi.stubEnv('NUXT_SESSION_SECRET', '1'.repeat(40))
    expect(samePassword('0123456789012345678901', appPassword())).toBe(true)
    expect(() => sessionKey()).not.toThrow()
  })
  it('end every session when the password or the session secret changes', () => {
    vi.stubEnv('NUXT_APP_PASSWORD', 'first password')
    vi.stubEnv('NUXT_SESSION_SECRET', KEY)
    const token = signSession({ user: 'owner' }, sessionKey())
    expect(verifySession(token, sessionKey())).not.toBeNull()
    vi.stubEnv('NUXT_APP_PASSWORD', 'second password')
    expect(verifySession(token, sessionKey())).toBeNull()
  })
  it('are never empty', () => {
    vi.stubEnv('NUXT_APP_PASSWORD', '')
    vi.stubEnv('NUXT_SESSION_SECRET', '')
    expect(() => appPassword()).toThrow('not set')
    expect(() => sessionKey()).toThrow('not set')
  })
})

describe('logged errors', () => {
  it('name the failure and the place, but no values', () => {
    const cause = Object.assign(new Error('Key (name)=(Siti) already exists'), { code: '23505', detail: 'Siti' })
    const failed = new DrizzleQueryError('update people set name = $1', ['Siti\n    at Siti (home)'], cause)
    const text = describeError(createError(failed))
    expect(text).toContain('23505')
    expect(text).toContain('security.test.ts')
    expect(text).not.toContain('Siti')
    expect(describeError(failed)).toMatch(/^DrizzleQueryError\n    at /)
  })
  it('copes with something that is not an error', () => {
    expect(describeError('Siti')).toBe('unknown error')
  })
})
