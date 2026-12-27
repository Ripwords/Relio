import { getRequestIP, getRequestProtocol, setCookie } from 'h3'
import type { H3Event } from 'h3'
import { sessionKey } from './secrets'
import { SESSION_TTL_S, cookieSecure, signSession } from './session'
import type { SessionPayload } from './session'

declare module 'h3' {
  interface H3EventContext {
    /** Set by the sign-in check for every request that passed it with a session. */
    session?: SessionPayload
  }
}

export const secureCookies = (event: H3Event): boolean =>
  cookieSecure(String(useRuntimeConfig(event).sessionCookieSecure), getRequestProtocol(event, { xForwardedProto: true }))

/** Signs the visitor in. With nothing given, by the household password. */
export function startSession(event: H3Event, by?: { how: 'google' | 'passkey', who: string }): void {
  setCookie(event, 'session', signSession({ user: 'owner', ...by }, sessionKey()), { httpOnly: true, sameSite: 'lax', secure: secureCookies(event), path: '/', maxAge: SESSION_TTL_S })
}

/** A short-lived cookie that only the routes under `path` are sent. */
export function setTicket(event: H3Event, name: string, value: string, path: string, maxAge: number): void {
  setCookie(event, name, value, { httpOnly: true, sameSite: 'lax', secure: secureCookies(event), path, maxAge })
}

/** Whose attempts are counted together. */
export const visitor = (event: H3Event): string => getRequestIP(event) ?? 'unknown'

/** The session the sign-in check let through. */
export function sessionOf(event: H3Event): SessionPayload {
  const { session } = event.context
  if (!session) throw createError({ statusCode: 401, statusMessage: 'Sign in first' })
  return session
}
