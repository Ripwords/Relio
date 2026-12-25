import { createLoginLimiter } from './login-rate-limit'
import { appPassword, samePassword } from './secrets'

export type SignIn = { state: 'ok' | 'wrong' } | { state: 'blocked', retryAfterS: number }

/** Checks the limit and counts the guess in one step, so guesses sent together cannot all pass the check first. */
export function signInGuard() {
  const limiter = createLoginLimiter({ max: 10, windowMs: 15 * 60 * 1000 })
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
