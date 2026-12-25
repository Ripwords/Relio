import { z } from 'zod'
import { SESSION_TTL_S, cookieSecure, signSession } from '../utils/session'
import { signInGuard } from '../utils/sign-in'

const Body = z.object({ password: z.string().max(1000) })
const MAX_BODY = 8 * 1024
const guess = signInGuard()

export default defineEventHandler(async (event) => {
  // Anyone can call this, so its size is checked before it is held in memory.
  const length = z.coerce.number().int().positive().max(MAX_BODY).safeParse(getHeader(event, 'content-length'))
  if (!length.success) throw createError({ statusCode: 413, statusMessage: 'That password is too long.' })
  const { password } = await readValidatedBody(event, Body.parse)
  const result = guess(getRequestIP(event) ?? 'unknown', password)
  if (result.state === 'blocked') {
    setResponseHeader(event, 'Retry-After', result.retryAfterS)
    throw createError({ statusCode: 429, statusMessage: 'Too many attempts. Try again in 15 minutes.' })
  }
  if (result.state === 'wrong') throw createError({ statusCode: 401, statusMessage: 'That password is not right.' })
  const config = useRuntimeConfig(event)
  setCookie(event, 'session', signSession({ user: 'owner' }, sessionKey()), {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(String(config.sessionCookieSecure), getRequestProtocol(event, { xForwardedProto: true })),
    path: '/',
    maxAge: SESSION_TTL_S,
  })
  return { ok: true }
})
