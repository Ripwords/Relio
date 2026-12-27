import { and, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../db/client'
import { passkeys } from '../../db/schema'
import type { SessionPayload, SignedIn } from '../utils/session'
import { GOOGLE_START_PATH } from '../utils/sign-in-config'
import type { SignInConfig } from '../utils/sign-in-config'

const live = (id: string) => and(eq(passkeys.id, id), isNull(passkeys.removedAt))

/**
 * Whether a signed session still lets its holder in. The password's always does. One made with Google ends when its
 * address leaves ALLOWED_EMAILS, and one made with a passkey when that passkey is removed, without touching the password.
 */
export async function sessionStands(db: Db, config: SignInConfig, session: SessionPayload): Promise<boolean> {
  if (session.how === 'password') return true
  if (session.how === 'google') return config.google.state === 'on' && config.google.allowed.includes(session.who)
  if (config.passkeys.state !== 'on' || !z.string().uuid().safeParse(session.who).success) return false
  const [row] = await db.select({ id: passkeys.id }).from(passkeys).where(live(session.who))
  return row !== undefined
}

/** What the sign-in page may offer besides the password. Each is the address to use it at, or null. */
export async function waysIn(db: Db, config: SignInConfig): Promise<{ google: string | null, passkeys: string | null }> {
  const google = config.google.state === 'on' && config.publicOrigin ? `${config.publicOrigin}${GOOGLE_START_PATH}` : null
  if (config.passkeys.state !== 'on') return { google, passkeys: null }
  const [any] = await db.select({ id: passkeys.id }).from(passkeys).where(isNull(passkeys.removedAt)).limit(1)
  return { google, passkeys: any ? config.passkeys.origin : null }
}

export interface SignInStatus {
  signedIn: SignedIn
  google: { state: 'on' | 'off' | 'problem', allowed: string[], problem: string | null }
  /** The address passkeys work at, or null when this install cannot have them. */
  passkeys: { address: string | null, problem: string | null }
}

/** For Settings. Never the client ID or its secret. */
export async function signInStatus(db: Db, config: SignInConfig, session: SessionPayload): Promise<SignInStatus> {
  const { google } = config
  const signedIn: SignedIn = session.how === 'password' ? { how: 'password', who: null } : { how: session.how, who: session.who }
  if (session.how === 'passkey') {
    const [row] = await db.select({ name: passkeys.name }).from(passkeys).where(eq(passkeys.id, session.who))
    signedIn.who = row?.name ?? ''
  }
  return {
    signedIn,
    google: { state: google.state, allowed: google.state === 'off' ? [] : google.allowed, problem: google.state === 'problem' ? google.problem : null },
    passkeys: { address: config.passkeys.state === 'on' ? config.passkeys.origin : null, problem: config.problem },
  }
}
