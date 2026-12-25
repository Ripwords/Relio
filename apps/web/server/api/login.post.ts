import { z } from 'zod'
import { createLoginLimiter } from '../utils/login-rate-limit'
import { samePassword } from '../utils/secrets'
import { SESSION_TTL_S, cookieSecure, signSession } from '../utils/session'

const Body = z.object({ password: z.string().max(1000) })
const limiter = createLoginLimiter({ max: 10, windowMs: 15 * 60 * 1000 })

export default defineEventHandler(async (event) => {
  const ip = getRequestIP(event) ?? 'unknown'
  const retryAfter = limiter.retryAfterS(ip)
  if (retryAfter !== null) {
    setResponseHeader(event, 'Retry-After', retryAfter)
    throw createError({ statusCode: 429, statusMessage: 'Too many attempts. Try again in 15 minutes.' })
  }
  const { password } = await readValidatedBody(event, Body.parse)
  const config = useRuntimeConfig(event)
  if (!samePassword(password, config.appPassword)) {
    limiter.fail(ip)
    throw createError({ statusCode: 401, statusMessage: 'That password is not right.' })
  }
  limiter.reset(ip)
  setCookie(event, 'session', signSession({ user: 'owner' }, config.sessionSecret), {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure(String(config.sessionCookieSecure), getRequestProtocol(event, { xForwardedProto: true })),
    path: '/',
    maxAge: SESSION_TTL_S,
  })
  return { ok: true }
})
