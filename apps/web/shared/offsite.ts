/** Where the copy away from this server can go. */
export const OFFSITE_PROVIDERS = ['google', 'dropbox', 's3'] as const
export type OffsiteProvider = typeof OFFSITE_PROVIDERS[number]
export const OFFSITE_NAMES: Record<OffsiteProvider, string> = { google: 'Google Drive', dropbox: 'Dropbox', s3: 'Other storage' }

/** Why a copy or a test file did not arrive. Written by the backup container. */
export const OFFSITE_PROBLEMS = ['signIn', 'full', 'unreachable', 'notFound', 'damaged', 'other'] as const
export type OffsiteProblem = typeof OFFSITE_PROBLEMS[number]

export const OFFSITE_GUIDE = 'https://github.com/Ripwords/Relio/blob/master/docs/offsite-backups.md'
const SPACE: Partial<Record<OffsiteProvider, string>> = { google: 'https://one.google.com/storage', dropbox: 'https://www.dropbox.com/account/plan' }
/** The backup container looks for a test every few seconds. Past this it is not running. */
const NO_ANSWER_MS = 90_000

export interface OffsiteView {
  /** Set in .env by whoever runs the server. It wins over a destination chosen here. */
  inEnv: boolean
  destination: {
    provider: OffsiteProvider
    /** The bucket, for storage that has one. */
    detail: string | null
    connectedAt: string
    test: { state: 'waiting', since: string } | { state: 'ok' } | { state: 'failed', problem: OffsiteProblem }
  } | null
  /** The latest backup run. */
  run: { finishedAt: string, offsite: 'off' | 'ok' | 'failed', problem: OffsiteProblem | null } | null
  /** The last copy that arrived. */
  last: { at: string, bytes: number | null } | null
}

export interface OffsiteLine {
  tone: 'ok' | 'waiting' | 'problem'
  text: string
  /** What solves it: sign in or enter keys again, try again now, or free up space at this address. */
  action: { kind: 'signIn' } | { kind: 'retry' } | { kind: 'space', url: string } | null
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

function problemLine(view: OffsiteView, problem: OffsiteProblem): OffsiteLine {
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
    case 'damaged': return { tone: 'problem', text: `The copy in ${where} did not pass its check. Disconnect, then connect to an empty folder or bucket.`, action: null }
    case 'other': return { tone: 'problem', text: `The copy to ${where} failed. Relio tries again every hour.`, action: view.inEnv ? null : retry }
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
    if (d.test.state === 'failed') return problemLine(view, d.test.problem)
  }
  // A run from before this destination was connected says nothing about it.
  const since = !view.inEnv && d ? Date.parse(d.connectedAt) : 0
  const run = view.run && Date.parse(view.run.finishedAt) >= since && view.run.offsite !== 'off' ? view.run : null
  const last = view.last && Date.parse(view.last.at) >= since ? view.last : null
  if (run?.offsite === 'failed') {
    const line = problemLine(view, run.problem ?? 'other')
    return last ? { ...line, text: `${line.text} Last copy: ${format(new Date(last.at))}.` } : line
  }
  if (last) return { tone: 'ok', text: `Copy in ${where}: ${format(new Date(last.at))}${last.bytes === null ? '' : `, ${size(last.bytes)}`}.`, action: null }
  return view.inEnv
    ? { tone: 'waiting', text: `A copy goes to ${where} with the next backup.`, action: null }
    : { tone: 'waiting', text: `Connected to ${where}. The first copy is on its way.`, action: null }
}
