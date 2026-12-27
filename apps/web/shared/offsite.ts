/** Where the copy away from this server can go. */
export const OFFSITE_PROVIDERS = ['google', 'dropbox', 's3'] as const
export type OffsiteProvider = typeof OFFSITE_PROVIDERS[number]
export const OFFSITE_NAMES: Record<OffsiteProvider, string> = { google: 'Google Drive', dropbox: 'Dropbox', s3: 'Other storage' }

/** Why a copy or a test file did not arrive. Written by the backup container. */
export const OFFSITE_PROBLEMS = ['signIn', 'full', 'unreachable', 'notFound', 'damaged', 'apiOff', 'other'] as const
export type OffsiteProblem = typeof OFFSITE_PROBLEMS[number]

export const OFFSITE_GUIDE = 'https://github.com/Ripwords/Relio/blob/master/docs/offsite-backups.md'
const SPACE: Partial<Record<OffsiteProvider, string>> = { google: 'https://one.google.com/storage', dropbox: 'https://www.dropbox.com/account/plan' }
/** The backup container looks for a test every few seconds. Past this it is not running. */
const NO_ANSWER_MS = 90_000
/** A test file that gets through after a failed copy asks for the copy again. Past this, that copy did not come. */
const RETRY_MS = 3_600_000

/** The providers that need a registration this server does not have, in one sentence with one guide to open. */
export function notSetUp(providers: OffsiteProvider[]): { text: string, link: string, anchor: string } | null {
  const [first, second] = providers
  if (!first) return null
  if (second) return { text: `${OFFSITE_NAMES[first]} and ${OFFSITE_NAMES[second]} are not set up on this server.`, link: 'How to set them up', anchor: '' }
  return { text: `${OFFSITE_NAMES[first]} is not set up on this server.`, link: 'How to set it up', anchor: first === 'google' ? '#google-drive' : '#dropbox' }
}

/** The address of S3 storage as the backup service needs it, or null when what was typed is not one. */
export function s3Address(text: string): string | null {
  const url = URL.canParse(text.trim()) ? new URL(text.trim()) : null
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') return null
  return url.origin
}
export const S3_BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/
/** One line with no spaces, so it cannot add a setting of its own. */
export const S3_KEY = /^[\x21-\x7E]{1,500}$/
export const S3_REGION = /^[a-z0-9-]{1,40}$/

export interface S3Form { endpoint: string, bucket: string, keyId: string, secretKey: string, region: string }

/** What is wrong with each field of the storage form, for the person filling it in. Empty when the server would accept it. */
export function s3Problems(form: S3Form): Partial<Record<keyof S3Form, string>> {
  const wrong: Partial<Record<keyof S3Form, string>> = {}
  if (form.endpoint.trim().length > 300 || !s3Address(form.endpoint)) wrong.endpoint = 'Type the whole address, such as https://s3.example.com, with nothing after it.'
  if (!S3_BUCKET.test(form.bucket.trim())) wrong.bucket = 'Use the bucket\'s name: lowercase letters, digits, dots and hyphens.'
  if (!S3_KEY.test(form.keyId.trim())) wrong.keyId = 'Paste the key ID with no spaces in it.'
  if (!S3_KEY.test(form.secretKey.trim())) wrong.secretKey = 'Paste the secret key with no spaces in it.'
  if (form.region.trim() && !S3_REGION.test(form.region.trim())) wrong.region = 'A region looks like eu-central-1. Leave it empty if you are not sure.'
  return wrong
}

export interface OffsiteView {
  /** Set in .env by whoever runs the server. It wins over a destination chosen here. */
  inEnv: boolean
  destination: {
    provider: OffsiteProvider
    /** The bucket, for storage that has one. */
    detail: string | null
    connectedAt: string
    /** `at` is when the last test file arrived. */
    test: { state: 'waiting', since: string } | { state: 'ok', at: string } | { state: 'failed', problem: OffsiteProblem, reason: string | null }
  } | null
  /** The latest backup run. `reason` is one short line of what the provider said about a failure. */
  run: { finishedAt: string, offsite: 'off' | 'ok' | 'failed', problem: OffsiteProblem | null, reason: string | null } | null
  /** The last copy that arrived: how large all of it is there, and how many backups it holds. */
  last: { at: string, bytes: number | null, copies: number | null } | null
}

export interface OffsiteLine {
  tone: 'ok' | 'waiting' | 'problem'
  text: string
  /** What solves it: sign in or enter keys again, try again now, or free up space at this address. */
  action: { kind: 'signIn' } | { kind: 'retry' } | { kind: 'space', url: string } | null
  /** Where the steps are, when the fix is made somewhere other than this page. */
  guide?: { label: string, url: string }
  /** What the provider said, when Relio has no sentence of its own for the failure. */
  detail?: string
}

export function size(bytes: number): string {
  const units = ['bytes', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) { value /= 1000; unit++ }
  return `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

const whenFormat = new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function whereOf(view: OffsiteView): string {
  const d = view.destination
  if (view.inEnv || !d) return 'the storage set in .env'
  return d.provider === 's3' ? d.detail ?? 'your storage' : OFFSITE_NAMES[d.provider]
}

function problemLine(view: OffsiteView, problem: OffsiteProblem, reason: string | null): OffsiteLine {
  const provider = view.inEnv ? null : view.destination?.provider ?? null
  const where = whereOf(view)
  const retry = { kind: 'retry' } as const
  switch (problem) {
    case 'signIn':
      if (provider === 'google') return { tone: 'problem', text: 'Google sign-in expired. If this happens every week, the Google project is still in Testing: publish it.', action: { kind: 'signIn' } }
      if (provider === 'dropbox') return { tone: 'problem', text: 'Dropbox sign-in expired.', action: { kind: 'signIn' } }
      if (provider === 's3') return { tone: 'problem', text: 'The storage did not accept the keys.', action: { kind: 'signIn' } }
      return { tone: 'problem', text: 'The storage set in .env did not accept its sign-in. Check it there.', action: null }
    case 'full': {
      const url = provider ? SPACE[provider] : undefined
      return { tone: 'problem', text: url ? 'Storage is full.' : 'Storage is full. Free up space where it is kept.', action: url ? { kind: 'space', url } : null }
    }
    case 'unreachable': return { tone: 'problem', text: `Could not reach ${where}. Relio tries again every hour.`, action: view.inEnv ? null : retry }
    case 'notFound': return { tone: 'problem', text: 'The bucket was not found. Check its name and the address.', action: provider === 's3' ? { kind: 'signIn' } : null }
    case 'damaged': {
      // Each place keeps the copy in one fixed folder, so a fresh copy needs that folder gone.
      const folder = provider === 'google' ? 'Delete the folder "Relio backup" there' : provider === 'dropbox' ? 'Delete the folder "backup" in Relio\'s app folder there' : 'Delete the folder "relio" in that bucket'
      return view.inEnv
        ? { tone: 'problem', text: `The copy in ${where} did not pass its check. Check it there.`, action: null }
        : { tone: 'problem', text: `The copy in ${where} did not pass its check. ${folder}, then press Try now.`, action: retry }
    }
    case 'apiOff': {
      // Trying again every hour mends nothing: someone has to enable the API in the project that owns the client.
      const guide = { label: 'How to turn it on', url: `${OFFSITE_GUIDE}#when-relio-says-google-drive-is-switched-off` }
      return view.inEnv
        ? { tone: 'problem', text: `The Google Drive API is switched off for the Google project behind ${where}. Turn it on there.`, action: null, guide }
        : { tone: 'problem', text: 'Google Drive is switched off for your Google project. Turn on the Google Drive API, then press Try now.', action: retry, guide }
    }
    case 'other': return { tone: 'problem', text: `The copy to ${where} failed. Relio tries again every hour.`, action: view.inEnv ? null : retry, ...(reason ? { detail: reason } : {}) }
  }
}

/** The one line under Backup about the copy away from this server. Null when none is set up. */
export function offsiteLine(view: OffsiteView, now: Date, format: (at: Date) => string = at => whenFormat.format(at)): OffsiteLine | null {
  const d = view.destination
  if (!view.inEnv && !d) return null
  const where = whereOf(view)
  if (!view.inEnv && d) {
    if (d.test.state === 'waiting') {
      return now.getTime() - Date.parse(d.test.since) > NO_ANSWER_MS
        ? { tone: 'problem', text: 'The backup service has not answered. Check that it is running.', action: { kind: 'retry' } }
        : { tone: 'waiting', text: `Sending a test file to ${where}…`, action: null }
    }
    if (d.test.state === 'failed') return problemLine(view, d.test.problem, d.test.reason)
  }
  // A run from before this destination was connected says nothing about it.
  const since = !view.inEnv && d ? Date.parse(d.connectedAt) : 0
  const run = view.run && Date.parse(view.run.finishedAt) >= since && view.run.offsite !== 'off' ? view.run : null
  const last = view.last && Date.parse(view.last.at) >= since ? view.last : null
  if (run?.offsite === 'failed') {
    const retried = !view.inEnv && d?.test.state === 'ok' ? Date.parse(d.test.at) : 0
    if (retried > Date.parse(run.finishedAt) && now.getTime() - retried < RETRY_MS) return { tone: 'waiting', text: `Sending the copy to ${where} again…`, action: null }
    const line = problemLine(view, run.problem ?? 'other', run.reason)
    return last ? { ...line, text: `${line.text} Last copy: ${format(new Date(last.at))}.` } : line
  }
  // For a place chosen here the size has a line of its own: see offsiteKept.
  if (last) return { tone: 'ok', text: `Copy in ${where}: ${format(new Date(last.at))}${last.bytes === null || !view.inEnv ? '' : `, ${size(last.bytes)}`}.`, action: null }
  return view.inEnv
    ? { tone: 'waiting', text: `A copy goes to ${where} with the next backup.`, action: null }
    : { tone: 'waiting', text: `Connected to ${where}. The first copy is on its way.`, action: null }
}

/**
 * What is kept in the place chosen here: where, how large, and how many backups. Null until a copy
 * has been measured, and for storage set in .env, which Relio never prunes.
 */
export function offsiteKept(view: OffsiteView): string | null {
  const d = view.destination
  const last = view.last
  if (view.inEnv || !d || !last || Date.parse(last.at) < Date.parse(d.connectedAt)) return null
  const measured = [
    ...(last.bytes === null ? [] : [size(last.bytes)]),
    ...(last.copies === null ? [] : [`${last.copies} ${last.copies === 1 ? 'copy' : 'copies'} kept`]),
  ]
  return measured.length ? [whereOf(view), ...measured].join(' · ') : null
}
