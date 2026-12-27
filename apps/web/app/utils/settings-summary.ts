import type { BackupState } from '../../server/services/backup-status'
import type { listMailboxes } from '../../server/services/mailboxes'
import { plural } from './format'

type Mailbox = Pick<Awaited<ReturnType<typeof listMailboxes>>[number], 'checkedAt' | 'checking' | 'problem'>
const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kuala_Lumpur' })
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' })
export const settingsTime = (at: Date): string => `${date.format(at)}, ${time.format(at)}`

export function mailboxSummary(boxes: readonly Mailbox[]): string {
  if (!boxes.length) return 'Connect a mailbox'
  const last = boxes.flatMap(m => m.checkedAt ?? []).sort().at(-1)
  const state = boxes.some(m => !m.checking && m.problem === 'signIn') ? 'Password needed'
    : boxes.some(m => !m.checking && m.problem) ? 'Check failed'
    : boxes.some(m => m.checking) ? 'Checking now'
    : last ? `Last check ${settingsTime(new Date(last))}` : 'Waiting for first check'
  return `${plural(boxes.length, 'mailbox', 'mailboxes')} · ${state}`
}

export function backupSummary(run: BackupState, copy: string | null): string {
  if (run.state === 'none') return copy ?? 'No backup yet'
  const when = settingsTime(new Date(run.finishedAt))
  if (run.state === 'late') return `Overdue · Last backup ${when}`
  if (run.state === 'failed' && run.offsite !== 'failed') return `Backup failed · ${when}`
  return copy ?? `Last backup ${when}`
}

/** What Home says about backups, or null when there is nothing to say. */
export function backupNotice(run: BackupState): { title: string, description: string, to: string, action: string } | null {
  const to = '/settings#backup'
  if (run.state === 'late') return { title: 'Backups have stopped', description: 'No backup has finished recently.', to, action: 'See backups' }
  if (run.state !== 'failed') return null
  if (run.local && run.offsite === 'failed') return { title: 'The off-site copy of your backup failed', description: 'The backup on this server is fine. Backup says what to do.', to, action: 'See what to do' }
  return { title: 'The last backup failed', description: 'Your records are safe here, but there is no fresh copy.', to, action: 'See backups' }
}
