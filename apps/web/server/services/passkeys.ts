import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import type { AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON } from '@simplewebauthn/server'
import { and, asc, eq, isNotNull, isNull, lt } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../db/client'
import { passkeys } from '../../db/schema'
import { oneTime } from '../utils/one-time'
import type { PasskeysOn } from '../utils/sign-in-config'
import { found, refuse, todayInMalaysia } from './common'

export const PASSKEY_TICKET_TTL_S = 5 * 60
/** How long a removed passkey can still be put back. */
const UNDO_MS = 24 * 60 * 60 * 1000

const tickets = oneTime(z.object({ challenge: z.string(), for: z.enum(['add', 'use']) }), PASSKEY_TICKET_TTL_S)
const b64 = z.string().min(1).max(4000).regex(/^[\w-]+$/)
const shared = { id: b64, rawId: b64, type: z.literal('public-key'), clientExtensionResults: z.object({}).passthrough().default({}), authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional() }
const Registration = z.object({ ...shared, response: z.object({ clientDataJSON: b64, attestationObject: z.string().min(1).max(20_000).regex(/^[\w-]+$/), transports: z.array(z.string().max(20)).max(10).optional() }).passthrough() })
const Authentication = z.object({ ...shared, response: z.object({ clientDataJSON: b64, authenticatorData: b64, signature: b64, userHandle: z.string().max(200).optional() }).passthrough() })

/** Extensions are never asked for, and their binary values have no place in what is sent to the browser as JSON. */
function plain<T extends { extensions?: unknown }>(options: T): Omit<T, 'extensions'> {
  const { extensions: _never, ...rest } = options
  return rest
}

export interface Passkey { id: string, name: string, addedOn: string, lastUsedOn: string | null }
type Row = typeof passkeys.$inferSelect
const shown = (r: Row): Passkey => ({ id: r.id, name: r.name, addedOn: todayInMalaysia(r.createdAt), lastUsedOn: r.lastUsedAt && todayInMalaysia(r.lastUsedAt) })
const kept = isNull(passkeys.removedAt)

export async function listPasskeys(db: Db): Promise<Passkey[]> {
  await db.delete(passkeys).where(lt(passkeys.removedAt, new Date(Date.now() - UNDO_MS)))
  return (await db.select().from(passkeys).where(kept).orderBy(asc(passkeys.createdAt), asc(passkeys.id))).map(shown)
}

/** What the browser needs to make a passkey, and the ticket that proves the answer is to this question. */
export async function registrationOptions(db: Db, site: PasskeysOn): Promise<{ options: Omit<PublicKeyCredentialCreationOptionsJSON, 'extensions'>, ticket: string }> {
  const existing = await db.select({ id: passkeys.credentialId, transports: passkeys.transports }).from(passkeys).where(kept)
  const options = plain(await generateRegistrationOptions({
    rpName: 'Relio',
    rpID: site.rpId,
    // One household, so every passkey is for the same account. The device shows this beside the site's name.
    userName: 'Relio',
    attestationType: 'none',
    excludeCredentials: existing,
    // Kept on the device itself, so signing in needs no name typed first.
    authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
  }))
  return { options, ticket: tickets.seal({ challenge: options.challenge, for: 'add' }) }
}

export async function addPasskey(db: Db, site: PasskeysOn, input: { name: string, response: unknown, ticket: string | undefined }): Promise<Passkey> {
  const response = Registration.safeParse(input.response)
  if (!response.success) throw refuse('Some details are missing or not valid.', 400)
  const ticket = tickets.open(input.ticket)
  if (ticket?.for !== 'add') throw refuse('That took too long. Try again.')
  // Typed as the library's own shape after the check above. It checks the contents itself.
  const answer: RegistrationResponseJSON = { ...response.data, response: { ...response.data.response, transports: undefined } }
  const result = await verifyRegistrationResponse({ response: answer, expectedChallenge: ticket.challenge, expectedOrigin: site.origin, expectedRPID: site.rpId, requireUserVerification: false })
    .catch(() => null)
  if (!result?.verified) throw refuse('That passkey could not be added. Try again.')
  const { credential } = result.registrationInfo
  return db.transaction(async (tx) => {
    await tx.delete(passkeys).where(and(eq(passkeys.credentialId, credential.id), isNotNull(passkeys.removedAt)))
    const [row] = await tx.insert(passkeys).values({
      name: input.name.trim(),
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter,
      transports: response.data.response.transports ?? [],
    }).onConflictDoNothing().returning()
    if (!row) throw refuse('This device already has a passkey here.')
    return shown(row)
  })
}

export async function authenticationOptions(site: PasskeysOn): Promise<{ options: Omit<PublicKeyCredentialRequestOptionsJSON, 'extensions'>, ticket: string }> {
  const options = plain(await generateAuthenticationOptions({ rpID: site.rpId, userVerification: 'preferred' }))
  return { options, ticket: tickets.seal({ challenge: options.challenge, for: 'use' }) }
}

export type PasskeyResult = { ok: true, id: string } | { ok: false, problem: 'expired' | 'unknown' | 'failed' }

/** Which passkey signed in, once its answer to this challenge checks out. */
export async function usePasskey(db: Db, site: PasskeysOn, input: { response: unknown, ticket: string | undefined }): Promise<PasskeyResult> {
  const ticket = tickets.open(input.ticket)
  if (ticket?.for !== 'use') return { ok: false, problem: 'expired' }
  const response = Authentication.safeParse(input.response)
  if (!response.success) return { ok: false, problem: 'failed' }
  const [row] = await db.select().from(passkeys).where(and(eq(passkeys.credentialId, response.data.id), kept))
  if (!row) return { ok: false, problem: 'unknown' }
  const answer: AuthenticationResponseJSON = response.data
  // Throws for another site, a changed answer, or a count that went backwards.
  const result = await verifyAuthenticationResponse({
    response: answer,
    expectedChallenge: ticket.challenge,
    expectedOrigin: site.origin,
    expectedRPID: site.rpId,
    requireUserVerification: false,
    credential: { id: row.credentialId, publicKey: new Uint8Array(Buffer.from(row.publicKey, 'base64url')), counter: row.counter },
  }).catch(() => null)
  if (!result?.verified) return { ok: false, problem: 'failed' }
  await db.update(passkeys).set({ counter: result.authenticationInfo.newCounter, lastUsedAt: new Date() }).where(eq(passkeys.id, row.id))
  return { ok: true, id: row.id }
}

/** Stops it at once. It can be put back for a day. */
export async function removePasskey(db: Db, id: string): Promise<void> {
  const [row] = await db.update(passkeys).set({ removedAt: new Date() }).where(and(eq(passkeys.id, id), kept)).returning({ id: passkeys.id })
  found(row, 'passkey')
}

export async function restorePasskey(db: Db, id: string): Promise<void> {
  const [row] = await db.update(passkeys).set({ removedAt: null }).where(and(eq(passkeys.id, id), isNotNull(passkeys.removedAt))).returning({ id: passkeys.id })
  found(row, 'passkey')
}
