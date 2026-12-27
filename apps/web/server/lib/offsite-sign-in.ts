import { z } from 'zod'
import { refuse } from '../services/common'

/** A key pair whoever runs the server registered with the provider. */
export interface OAuthClient { id: string, secret: string }
/** A sign-in that lasts: the backup service renews the short-lived half with the lasting half. */
export interface OffsiteToken { accessToken: string, refreshToken: string, expiresIn: number }
export interface HttpAnswer { status: number, body: unknown }
/** Posts a form and returns the answer, whatever its status. Throws only when the provider cannot be reached. */
export type Http = (url: string, form: Record<string, string>, basic?: { user: string, pass: string }) => Promise<HttpAnswer>

export const postForm: Http = async (url, form, basic) => {
  const headers: Record<string, string> = { accept: 'application/json' }
  if (basic) headers.authorization = `Basic ${Buffer.from(`${basic.user}:${basic.pass}`).toString('base64')}`
  const response = await fetch(url, { method: 'POST', headers, body: new URLSearchParams(form), signal: AbortSignal.timeout(20_000) })
  return { status: response.status, body: await response.json().catch(() => null) }
}

const GOOGLE_CODES = 'https://oauth2.googleapis.com/device/code'
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token'
/** Only files Relio itself made. */
const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
const DROPBOX_TOKEN = 'https://api.dropboxapi.com/oauth2/token'

const Codes = z.object({ device_code: z.string().min(1), user_code: z.string().min(1), verification_url: z.string().url(), expires_in: z.number().positive(), interval: z.number().positive().default(5) })
const Granted = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1), expires_in: z.number().positive().default(3600) })
const Failed = z.object({ error: z.string() })

const errorOf = (answer: HttpAnswer): string | null => Failed.safeParse(answer.body).data?.error ?? null
const tokenOf = (body: unknown): OffsiteToken | null => {
  const granted = Granted.safeParse(body).data
  return granted ? { accessToken: granted.access_token, refreshToken: granted.refresh_token, expiresIn: granted.expires_in } : null
}
/** The cause can quote what was sent, so it is dropped. */
async function reach(name: string, ask: () => Promise<HttpAnswer>): Promise<HttpAnswer> {
  try { return await ask() }
  catch { throw refuse(`${name} could not be reached. Try again.`) }
}

export interface GoogleShown { userCode: string, address: string, expiresAt: string, interval: number }
export type GooglePoll =
  | { state: 'pending', interval: number }
  | { state: 'approved', client: OAuthClient, token: OffsiteToken }
  /** The person said no, the code ran out, or no sign-in was started. */
  | { state: 'denied' | 'expired' | 'none' }

/**
 * Google's sign-in for devices: the person types a short code on any device, and this asks Google
 * whether they have. One sign-in at a time, held in memory until it ends.
 */
export function createGoogleSignIn(http: Http, now: () => number = Date.now) {
  let pending: { client: OAuthClient, deviceCode: string, interval: number, expiresAt: number, askAfter: number } | null = null

  async function start(client: OAuthClient): Promise<GoogleShown> {
    pending = null
    const answer = await reach('Google', () => http(GOOGLE_CODES, { client_id: client.id, scope: GOOGLE_SCOPE }))
    const codes = Codes.safeParse(answer.body).data
    if (answer.status !== 200 || !codes) {
      throw refuse(errorOf(answer) === 'invalid_client'
        ? 'Google did not accept this server\'s client. Check GOOGLE_BACKUP_CLIENT_ID, and that its type is "TVs and Limited Input devices".'
        : 'Google did not start the sign-in. Try again.')
    }
    const expiresAt = now() + codes.expires_in * 1000
    pending = { client, deviceCode: codes.device_code, interval: codes.interval, expiresAt, askAfter: now() + codes.interval * 1000 }
    return { userCode: codes.user_code, address: codes.verification_url, expiresAt: new Date(expiresAt).toISOString(), interval: codes.interval }
  }

  async function poll(): Promise<GooglePoll> {
    const p = pending
    if (!p) return { state: 'none' }
    if (now() >= p.expiresAt) { pending = null; return { state: 'expired' } }
    if (now() < p.askAfter) return { state: 'pending', interval: p.interval }
    // Set before asking, so two tabs polling together still ask once.
    p.askAfter = now() + p.interval * 1000
    const answer = await reach('Google', () => http(GOOGLE_TOKEN, {
      client_id: p.client.id, client_secret: p.client.secret, device_code: p.deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    }))
    const token = answer.status === 200 ? tokenOf(answer.body) : null
    if (token) { pending = null; return { state: 'approved', client: p.client, token } }
    const error = errorOf(answer)
    if (error === 'authorization_pending') return { state: 'pending', interval: p.interval }
    if (error === 'slow_down') {
      p.interval += 5
      p.askAfter = now() + p.interval * 1000
      return { state: 'pending', interval: p.interval }
    }
    pending = null
    return { state: error === 'access_denied' ? 'denied' : 'expired' }
  }

  return { start, poll }
}

/** Where the person allows Relio into its own folder. With no return address, Dropbox shows a code to copy. */
export const dropboxAddress = (appKey: string): string =>
  `https://www.dropbox.com/oauth2/authorize?${new URLSearchParams({ client_id: appKey, response_type: 'code', token_access_type: 'offline' })}`

export async function exchangeDropboxCode(http: Http, app: OAuthClient, code: string): Promise<OffsiteToken> {
  const answer = await reach('Dropbox', () => http(DROPBOX_TOKEN, { code: code.trim(), grant_type: 'authorization_code' }, { user: app.id, pass: app.secret }))
  const token = answer.status === 200 ? tokenOf(answer.body) : null
  if (token) return token
  if (answer.status === 401 || errorOf(answer) === 'invalid_client') throw refuse('Dropbox did not accept this server\'s app key. Check DROPBOX_APP_KEY and DROPBOX_APP_SECRET.')
  throw refuse('Dropbox did not accept that code. Open Dropbox again for a new one.')
}
