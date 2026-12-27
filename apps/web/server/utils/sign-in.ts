import { createLoginLimiter } from './login-rate-limit'
import { appPassword, samePassword } from './secrets'

export type SignIn = { state: 'ok' | 'wrong' } | { state: 'blocked', retryAfterS: number }
export interface Blocked { ok: false, problem: 'blocked', retryAfterS: number }

export const signInAttempts = () => createLoginLimiter({ max: 10, windowMs: 15 * 60 * 1000 })
type Attempts = ReturnType<typeof signInAttempts>
/** One count for each visitor across the password, Google and passkeys, so adding a way in adds no guesses. */
export const attempts = signInAttempts()

/** Checks the limit and counts the guess in one step, so guesses sent together cannot all pass the check first. */
export function signInGuard(limiter: Attempts = signInAttempts()) {
  return (from: string, password: string): SignIn => {
    const retryAfterS = limiter.retryAfterS(from)
    if (retryAfterS !== null) return { state: 'blocked', retryAfterS }
    if (!samePassword(password, appPassword())) {
      limiter.fail(from)
      return { state: 'wrong' }
    }
    limiter.reset(from)
    return { state: 'ok' }
  }
}

/** The same for a sign-in that takes time to check. It is counted before it runs, and forgiven when it succeeds. */
export async function attempt<T extends { ok: boolean }>(limiter: Attempts, from: string, run: () => Promise<T>): Promise<T | Blocked> {
  const retryAfterS = limiter.retryAfterS(from)
  if (retryAfterS !== null) return { ok: false, problem: 'blocked', retryAfterS }
  limiter.fail(from)
  const result = await run()
  if (result.ok) limiter.reset(from)
  return result
}
