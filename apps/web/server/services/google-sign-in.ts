import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import type { JWTVerifyGetKey } from 'jose'
import { z } from 'zod'
import { safeRedirect } from '../../shared/safe-redirect'
import { oneTime } from '../utils/one-time'
import type { GoogleOn } from '../utils/sign-in-config'

/** Google's published addresses for OpenID Connect. */
export const GOOGLE = {
  authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  keys: 'https://www.googleapis.com/oauth2/v3/certs',
  issuers: ['https://accounts.google.com', 'accounts.google.com'],
}
export const GOOGLE_TICKET_TTL_S = 10 * 60

const tickets = oneTime(z.object({ state: z.string(), nonce: z.string(), verifier: z.string(), returnTo: z.string() }), GOOGLE_TICKET_TTL_S)
const random = (): string => randomBytes(32).toString('base64url')
const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
let googleKeys: JWTVerifyGetKey | undefined

/** Where to send the browser, and the ticket to keep in its cookie until Google sends it back. */
export function startGoogleSignIn(config: GoogleOn, returnTo: unknown, now = new Date()): { url: string, cookie: string } {
  const [state, nonce, verifier] = [random(), random(), random()]
  const url = new URL(GOOGLE.authorize)
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: 'openid email',
    state,
    nonce,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString()
  return { url: url.href, cookie: tickets.seal({ state, nonce, verifier, returnTo: typeof returnTo === 'string' ? returnTo : '/' }, now.getTime()) }
}

export type GoogleProblem = 'cancelled' | 'expired' | 'failed' | 'not-allowed'
export type GoogleResult = { ok: true, email: string, returnTo: string } | { ok: false, problem: GoogleProblem }

const Query = z.object({ code: z.string().min(1).max(2000).optional(), state: z.string().max(200).optional(), error: z.string().max(200).optional() })
const TokenReply = z.object({ id_token: z.string().min(1) })
const Claims = z.object({ nonce: z.string(), email: z.string().min(3).max(320), email_verified: z.unknown() })

export interface GoogleAnswer {
  config: GoogleOn
  /** What Google added to the callback address. */
  query: unknown
  cookie: string | undefined
  exchange?: (url: string, init?: RequestInit) => Promise<Response>
  keys?: JWTVerifyGetKey
  now?: Date
}

/** Checks what Google sent back. Only a verified address on the list gets in. */
export async function finishGoogleSignIn({ config, query, cookie, exchange = fetch, keys, now = new Date() }: GoogleAnswer): Promise<GoogleResult> {
  const ticket = tickets.open(cookie, now.getTime())
  const answer = Query.safeParse(query)
  if (!ticket || !answer.success || !answer.data.state || !same(answer.data.state, ticket.state)) return { ok: false, problem: 'expired' }
  if (answer.data.error) return { ok: false, problem: answer.data.error === 'access_denied' ? 'cancelled' : 'failed' }
  if (!answer.data.code) return { ok: false, problem: 'failed' }
  try {
    const reply = await exchange(GOOGLE.token, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'accept': 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: answer.data.code, client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: config.redirectUri, code_verifier: ticket.verifier }).toString(),
      signal: AbortSignal.timeout(15_000),
    })
    if (!reply.ok) return { ok: false, problem: 'failed' }
    const { id_token: idToken } = TokenReply.parse(await reply.json())
    googleKeys ??= createRemoteJWKSet(new URL(GOOGLE.keys))
    const { payload } = await jwtVerify(idToken, keys ?? googleKeys, { issuer: GOOGLE.issuers, audience: config.clientId, algorithms: ['RS256'], currentDate: now, requiredClaims: ['exp', 'iat', 'sub'] })
    const claims = Claims.parse(payload)
    if (!same(claims.nonce, ticket.nonce)) return { ok: false, problem: 'failed' }
    const email = claims.email.toLowerCase()
    if (claims.email_verified !== true || !config.allowed.includes(email)) return { ok: false, problem: 'not-allowed' }
    return { ok: true, email, returnTo: safeRedirect(ticket.returnTo, new URL(config.redirectUri).origin) }
  }
  catch {
    // Nothing from Google's answer is logged or shown: it can hold the code or the token.
    return { ok: false, problem: 'failed' }
  }
}
