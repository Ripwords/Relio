import { isIP } from 'node:net'

export const GOOGLE_START_PATH = '/api/auth/google'
/** Registered with Google by each install, so it never changes. */
export const GOOGLE_CALLBACK_PATH = '/api/auth/google/callback'

export interface GoogleOn { state: 'on', clientId: string, clientSecret: string, redirectUri: string, allowed: string[] }
export type GoogleConfig = { state: 'off' } | GoogleOn | { state: 'problem', problem: string, allowed: string[] }
export interface PasskeysOn { state: 'on', rpId: string, origin: string }
export interface SignInConfig {
  /** Where people open the app, from PUBLIC_URL. */
  publicOrigin: string | null
  /** What is wrong with PUBLIC_URL itself. */
  problem: string | null
  google: GoogleConfig
  passkeys: PasskeysOn | { state: 'off' }
}

type Env = Record<string, string | undefined>

function publicAddress(value: string): URL | null {
  if (!URL.canParse(value)) return null
  const url = new URL(value)
  const plain = ['http:', 'https:'].includes(url.protocol) && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password
  return plain ? url : null
}

const isAddress = (host: string): boolean => isIP(host.replace(/^\[|\]$/g, '')) !== 0

function google(env: Env, url: URL | null, urlProblem: string | null): GoogleConfig {
  const [clientId, clientSecret] = [env.GOOGLE_SIGNIN_CLIENT_ID?.trim() ?? '', env.GOOGLE_SIGNIN_CLIENT_SECRET?.trim() ?? '']
  const listed = (env.ALLOWED_EMAILS ?? '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
  if (!clientId && !clientSecret && !listed.length) return { state: 'off' }
  const allowed = listed.filter(e => /^[^\s@]+@[^\s@]+$/.test(e))
  const missing = [['GOOGLE_SIGNIN_CLIENT_ID', clientId], ['GOOGLE_SIGNIN_CLIENT_SECRET', clientSecret], ['ALLOWED_EMAILS', listed.length]].filter(([, set]) => !set).map(([name]) => `${name} is not set.`)
  const problems = [
    ...missing,
    ...(allowed.length < listed.length ? ['ALLOWED_EMAILS has an entry that is not an email address.'] : []),
    ...(urlProblem ? [urlProblem] : !url ? ['PUBLIC_URL is not set.'] : []),
    // Google refuses to send people back to anything else.
    ...(url && (url.protocol !== 'https:' || isAddress(url.hostname) || !url.hostname.includes('.')) ? ['PUBLIC_URL must be an https address with a domain name, not an IP address.'] : []),
  ]
  if (problems.length || !url) return { state: 'problem', problem: problems.join(' '), allowed }
  return { state: 'on', clientId, clientSecret, redirectUri: `${url.origin}${GOOGLE_CALLBACK_PATH}`, allowed }
}

/** Which ways in this install offers besides the password. Anything half set up stays off. */
export function signInConfig(env: Env = process.env): SignInConfig {
  const value = env.PUBLIC_URL?.trim() ?? ''
  const url = value ? publicAddress(value) : null
  const problem = value && !url ? 'PUBLIC_URL must be an address such as https://relio.example, with nothing after it.' : null
  return {
    publicOrigin: url?.origin ?? null,
    problem,
    google: google(env, url, problem),
    // Browsers only keep passkeys for a name, and only over HTTPS.
    passkeys: url && url.protocol === 'https:' && !isAddress(url.hostname) ? { state: 'on', rpId: url.hostname, origin: url.origin } : { state: 'off' },
  }
}
