import { createHash, timingSafeEqual } from 'node:crypto'

const MIN_SECRET_LENGTH = 32
const MIN_PASSWORD_LENGTH = 10

function problem(name: string, value: string | undefined, min: number): string | null {
  if (!value) return `${name} is not set.`
  if (value.startsWith('change-me')) return `${name} is still the example value from .env.example.`
  if (value.length < min) return `${name} is shorter than ${min} characters.`
  return null
}

/** Reasons not to start. Stored documents depend on every one of these. */
export function secretProblems(env: Record<string, string | undefined>): string[] {
  return [
    problem('APP_PASSWORD', env.NUXT_APP_PASSWORD, MIN_PASSWORD_LENGTH),
    problem('SESSION_SECRET', env.NUXT_SESSION_SECRET, MIN_SECRET_LENGTH),
    problem('ENCRYPTION_KEY', env.ENCRYPTION_KEY, MIN_SECRET_LENGTH),
  ].filter(p => p !== null)
}

export function encryptionKey(): string {
  const key = process.env.ENCRYPTION_KEY
  if (!key) throw new Error('ENCRYPTION_KEY is not set')
  return key
}

/** Hashing first gives both sides one length, so neither length nor content shows in the timing. */
export function samePassword(given: string, expected: string): boolean {
  if (!expected) return false
  const digest = (s: string): Buffer => createHash('sha256').update(s).digest()
  return timingSafeEqual(digest(given), digest(expected))
}

/** Only a path on this site is a safe place to send someone after sign-in. */
export function safeRedirect(target: unknown): string {
  return typeof target === 'string' && /^\/(?![/\\])/.test(target) && !target.startsWith('/login') ? target : '/'
}
