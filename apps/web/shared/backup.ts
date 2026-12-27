import type { OffsiteProblem } from './offsite'

interface Evidence {
  local: string | null
  copied: string | null
  tested: string | null
  connected: boolean
  failed: boolean
  problem: boolean
  testFailed: boolean
  saved: boolean
}

/** Two daily cycles without a copy, or a month without reading one, calls for a check. */
export function protection(e: Evidence, now: number) {
  const recent = (at: string | null, days: number) => at && Date.parse(at) <= now && now - Date.parse(at) <= days * 86400000
  if (e.failed) return 'local'
  if (!e.connected) return 'connect'
  if (e.problem) return 'destination'
  if (!recent(e.local, 2) || !recent(e.copied, 2)) return 'backup'
  if (e.testFailed) return 'failed'
  if (!e.saved) return 'save'
  if (!recent(e.tested, 30)) return 'read'
  return 'protected'
}

export const fixes: Record<OffsiteProblem | 'local' | 'missing', string> = {
  signIn: 'Access expired or was refused. Reconnect the destination.',
  full: 'Storage is full. Free space or raise the quota, then try again.',
  password: 'Check the original backup password in .env before trying again.',
  unreachable: 'Check the network and try again.',
  notFound: 'Check the bucket and address, then reconnect.',
  damaged: 'The copy failed its check. Keep it and back up to a different location.',
  apiOff: 'Enable the Google Drive API and check the connection again.',
  local: 'Check free space, disk access and the backup service log.',
  missing: 'The backup disk is missing. Reconnect it before trying again.',
  other: 'Check the backup service log and connection, then try again.',
}
