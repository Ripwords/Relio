import { z } from 'zod'
import type { Db } from '../../db/client'
import { backupDestination } from '../../db/schema'
import { S3_BUCKET, S3_KEY, S3_REGION, s3Address } from '../../shared/offsite'
import type { OffsiteProvider, OffsiteView } from '../../shared/offsite'
import type { OAuthClient, OffsiteToken } from '../lib/offsite-sign-in'
import { encryptText } from '../utils/encryption'
import { offsiteRun } from './backup-status'
import { found, refuse } from './common'

type Env = Record<string, string | undefined>

/** The providers whoever runs the server has registered Relio with. Null means not set up here. */
export function offsiteProviders(env: Env): { google: OAuthClient | null, dropbox: OAuthClient | null } {
  const pair = (id: string | undefined, secret: string | undefined): OAuthClient | null => id && secret ? { id, secret } : null
  return { google: pair(env.GOOGLE_BACKUP_CLIENT_ID, env.GOOGLE_BACKUP_CLIENT_SECRET), dropbox: pair(env.DROPBOX_APP_KEY, env.DROPBOX_APP_SECRET) }
}

const oneLine = /^[\x20-\x7E]+$/
export const S3Input = z.object({
  endpoint: z.string().trim().max(300).transform((text, ctx) => {
    const address = s3Address(text)
    if (!address) {
      ctx.addIssue({ code: 'custom', message: 'An address such as https://s3.example.com' })
      return z.NEVER
    }
    return address
  }),
  bucket: z.string().trim().regex(S3_BUCKET),
  // A pasted key often brings a space or a line break with it.
  keyId: z.string().trim().regex(S3_KEY),
  secretKey: z.string().trim().regex(S3_KEY),
  region: z.string().trim().regex(S3_REGION).nullish().transform(r => r ?? null),
})
export type S3Details = z.output<typeof S3Input>

/** Most S3 storage names its region in its address. The rest accept the usual default. */
export function s3Region(endpoint: string): string {
  const host = new URL(endpoint).hostname
  if (host.endsWith('.r2.cloudflarestorage.com')) return 'auto'
  return /(?:^|\.)s3[.-]([a-z]+[0-9-][a-z0-9-]*)\./.exec(host)?.[1] ?? 'us-east-1'
}

/** The backup service reaches the copy as "relio:", whatever is behind it. */
function settingsFor(remote: [string, string][], folder: string): string {
  const lines = ['[offsite]', ...remote.map(([name, value]) => `${name} = ${value}`), '', '[relio]', 'type = alias', `remote = offsite:${folder}`, '']
  // A value with a line break would add settings of its own.
  for (const [, value] of remote) if (!oneLine.test(value)) throw new Error('A setting for the backup service is not one line')
  return lines.join('\n')
}

const tokenLine = (token: OffsiteToken, now: Date): string => JSON.stringify({
  access_token: token.accessToken, token_type: 'Bearer', refresh_token: token.refreshToken, expiry: new Date(now.getTime() + token.expiresIn * 1000).toISOString(),
})

export const googleSettings = (client: OAuthClient, token: OffsiteToken, now: Date): string => settingsFor([
  ['type', 'drive'], ['client_id', client.id], ['client_secret', client.secret], ['scope', 'drive.file'], ['token', tokenLine(token, now)],
  // Without this, what Relio prunes sits in Google's trash and counts against the storage for 30 more days.
  ['use_trash', 'false'],
], 'Relio backup')

/** Dropbox keeps Relio inside its own app folder, so the path is within that. */
export const dropboxSettings = (app: OAuthClient, token: OffsiteToken, now: Date): string => settingsFor([
  ['type', 'dropbox'], ['client_id', app.id], ['client_secret', app.secret], ['token', tokenLine(token, now)],
], 'backup')

export const s3Settings = (s3: S3Details): string => settingsFor([
  ['type', 's3'], ['provider', s3.endpoint.endsWith('.r2.cloudflarestorage.com') ? 'Cloudflare' : 'Other'], ['endpoint', s3.endpoint], ['region', s3.region ?? s3Region(s3.endpoint)],
  ['access_key_id', s3.keyId], ['secret_access_key', s3.secretKey],
  // The keys are limited to one bucket, so they may not look for it or create it.
  ['no_check_bucket', 'true'],
], `${s3.bucket}/relio`)

export interface NewDestination { provider: OffsiteProvider, detail: string | null, settings: string }

/** Replaces any earlier destination, and asks the backup service to send a test file. */
export async function connect(db: Db, secret: string, { provider, detail, settings }: NewDestination, now = new Date()): Promise<void> {
  const values = { provider, detail, encryptedSettings: encryptText(settings, secret), connectedAt: now, testRequestedAt: now, testedAt: null, testProblem: null, testReason: null }
  await db.insert(backupDestination).values(values).onConflictDoUpdate({ target: backupDestination.only, set: values })
}

export async function requestTest(db: Db, now = new Date()): Promise<void> {
  found((await db.update(backupDestination).set({ testRequestedAt: now }).returning({ only: backupDestination.only }))[0], 'destination')
}

/** The copies already there stay. Only the sign-in is forgotten. */
export async function disconnect(db: Db): Promise<void> {
  await db.delete(backupDestination)
}

export const offsiteInEnv = (env: Env): boolean => Boolean(env.BACKUP_OFFSITE_IN_ENV)

export async function offsiteView(db: Db, stateDir: string, env: Env): Promise<OffsiteView> {
  const [[row], { run, last }] = await Promise.all([db.select().from(backupDestination), offsiteRun(stateDir)])
  const destination = row
    ? {
        provider: row.provider,
        detail: row.detail,
        connectedAt: row.connectedAt.toISOString(),
        test: row.testedAt === null || (row.testRequestedAt !== null && row.testedAt < row.testRequestedAt)
          ? { state: 'waiting' as const, since: (row.testRequestedAt ?? row.connectedAt).toISOString() }
          : row.testProblem ? { state: 'failed' as const, problem: row.testProblem, reason: row.testReason } : { state: 'ok' as const, at: row.testedAt.toISOString() },
      }
    : null
  return { inEnv: offsiteInEnv(env), destination, run, last }
}

/** The key pair for a provider, or the reason there is none. */
export function clientFor(env: Env, provider: 'google' | 'dropbox'): OAuthClient {
  const client = offsiteProviders(env)[provider]
  if (!client) throw refuse(`${provider === 'google' ? 'Google Drive' : 'Dropbox'} is not set up on this server.`, 409)
  return client
}
