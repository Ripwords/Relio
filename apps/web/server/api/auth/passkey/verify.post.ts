import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { refuse } from '../../../services/common'
import { usePasskey } from '../../../services/passkeys'
import { attempt, attempts } from '../../../utils/sign-in'
import { signInConfig } from '../../../utils/sign-in-config'

const MAX_BODY = 32 * 1024
const PROBLEMS = {
  expired: 'That took too long. Try again.',
  unknown: 'This passkey is not set up here. Sign in with the password.',
  failed: 'That passkey did not work. Try again, or use the password.',
}

export default defineEventHandler(async (event) => {
  // Anyone can call this, so its size is checked before it is held in memory.
  const length = z.coerce.number().int().positive().max(MAX_BODY).safeParse(getHeader(event, 'content-length'))
  if (!length.success) throw createError({ statusCode: 413, statusMessage: 'That is too long.' })
  const { passkeys } = signInConfig()
  if (passkeys.state !== 'on') throw refuse('Passkeys are not set up here. Sign in with the password.', 409)
  const ticket = getCookie(event, 'passkey_use')
  deleteCookie(event, 'passkey_use', { path: '/api/auth/passkey' })
  const response: unknown = await readBody(event)
  const result = await attempt(attempts, visitor(event), () => usePasskey(getDb(), passkeys, { response, ticket }))
  if (result.ok) {
    startSession(event, { how: 'passkey', who: result.id })
    return { ok: true }
  }
  if (result.problem === 'blocked') {
    setResponseHeader(event, 'Retry-After', result.retryAfterS)
    throw createError({ statusCode: 429, statusMessage: 'Too many attempts. Try again in 15 minutes.' })
  }
  throw createError({ statusCode: 401, statusMessage: PROBLEMS[result.problem] })
})
