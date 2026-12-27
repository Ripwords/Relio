import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { backupReport } from '../server/services/backup-status'
import { afterEach, expect, it, vi } from 'vitest'
import { protection } from '../shared/backup'
import { confirmReveal } from '../server/services/backup-control'
import { signInGuard } from '../server/utils/sign-in'

const now = Date.parse('2026-12-27T03:00:00Z')
const recent = new Date(now - 3600000).toISOString()
const stale = new Date(now - 9 * 86400000).toISOString()
const good = { local: recent, copied: recent, connected: true, saved: true, tested: recent, failed: false, problem: false, testFailed: false }
it('only calls recent, tested copies with saved keys protected', () => {
  expect(protection(good, now)).toBe('protected')
  for (const patch of [{ local: stale }, { copied: stale }, { local: null }, { copied: null }, { failed: true }, { problem: true }, { saved: false }, { tested: null }, { testFailed: true }, { connected: false }, { tested: new Date(now - 32 * 86400000).toISOString() }]) {
    expect(protection({ ...good, ...patch }, now)).not.toBe('protected')
  }
})
afterEach(() => { vi.unstubAllEnvs() })
it('requires a session and a fresh, rate-limited Relio password check before accessing the socket', async () => {
  vi.stubEnv('NUXT_APP_PASSWORD', 'fictional login')
  const guard = signInGuard()
  const read = vi.fn(async () => 'fictional backup')
  await expect(confirmReveal(false, 'fictional login', 'one', guard, read)).rejects.toMatchObject({ statusCode: 401 })
  for (let i = 0; i < 10; i++) await expect(confirmReveal(true, 'wrong', 'one', guard, read)).rejects.toMatchObject({ statusCode: 403 })
  await expect(confirmReveal(true, 'fictional login', 'one', guard, read)).rejects.toMatchObject({ statusCode: 429 })
  expect(read).not.toHaveBeenCalled()
  await expect(confirmReveal(true, 'fictional login', 'two', guard, read)).resolves.toBe('fictional backup')
})

it('discards the old account and restore result after a switch and resets the reminder on password change', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'backup-report-'))
  try {
    const revision = 'a'.repeat(64)
    const entry = { at: recent, ok: true, problem: null, connected: String(Date.parse(stale)) }
    await writeFile(join(dir, 'schedule.json'), JSON.stringify({ revision, at: '04:20', zone: 'UTC' }))
    await writeFile(join(dir, 'history.json'), JSON.stringify([
      { ...entry, kind: 'read' }, { ...entry, kind: 'offsite', account: 'Former' }, { ...entry, kind: 'local', connected: null },
    ]))
    const view = { inEnv: false, run: null, last: null, destination: {
      provider: 'google' as const, connectedAt: stale, detail: null, test: { state: 'ok' as const, at: stale },
    } }
    const report = await backupReport(dir, view, revision)
    expect(report.test?.ok).toBe(true)
    expect(report.saved).toBe(true)
    expect(JSON.stringify(report)).not.toContain(revision)
    view.destination.connectedAt = recent
    const changed = await backupReport(dir, view, 'older')
    expect(changed.saved).toBe(false)
    expect(changed.history.map(row => row.kind)).toEqual(['local'])
    expect(changed.test).toBeUndefined()
    expect(changed.latest).toBeUndefined()
  }
  finally { await rm(dir, { recursive: true }) }
})
