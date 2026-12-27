import { expect, it } from 'vitest'
import { backupSummary, mailboxSummary } from '../app/utils/settings-summary'

const checked = { checking: false, checkedAt: '2026-12-24T18:41:00Z', problem: null }
it('invites setup once and shows the last mailbox check in Malaysia', () => {
  expect(mailboxSummary([])).toBe('Connect a mailbox')
  expect(mailboxSummary([checked, { ...checked, checkedAt: '2026-12-21T00:00:00Z' }])).toBe('2 mailboxes · Last check 25 Dec, 02:41')
})
it('surfaces a mailbox problem even while another is checking', () => {
  expect(mailboxSummary([{ ...checked, checking: true }, { ...checked, problem: 'signIn' }])).toBe('2 mailboxes · Password needed')
})
it('distinguishes a missing, late or failed local backup from an off-site problem', () => {
  const run = { finishedAt: checked.checkedAt, offsite: 'ok' as const }
  expect(backupSummary({ state: 'none' }, null)).toBe('No backup yet')
  expect(backupSummary({ ...run, state: 'late' }, 'Copy ready')).toContain('Overdue')
  expect(backupSummary({ ...run, state: 'failed' }, 'Copy ready')).toContain('Backup failed')
  expect(backupSummary({ ...run, state: 'failed', offsite: 'failed' }, 'Copy failed')).toBe('Copy failed')
  expect(backupSummary({ ...run, state: 'ok' }, 'Copy ready')).toBe('Copy ready')
})
