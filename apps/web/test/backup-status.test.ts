import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { backupState } from '../server/services/backup-status'

const NOW = new Date('2026-12-25T12:00:00Z')
let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'relio-state-')) })
afterEach(() => rm(dir, { recursive: true, force: true }))
const write = (value: unknown) => writeFile(join(dir, 'status.json'), typeof value === 'string' ? value : JSON.stringify(value))

describe('backup state', () => {
  it('says there is no backup when none has run or the record is unreadable', async () => {
    expect(await backupState(dir, NOW)).toEqual({ state: 'none' })
    await write('{"half')
    expect(await backupState(dir, NOW)).toEqual({ state: 'none' })
  })

  it('never calls an old or half-finished backup fine', async () => {
    await write({ finishedAt: '2026-12-25T03:00:00Z', ok: true, offsite: 'off' })
    expect(await backupState(dir, NOW)).toMatchObject({ state: 'ok', offsite: 'off', local: true })
    await write({ finishedAt: '2026-12-22T03:00:00Z', ok: true, offsite: 'ok' })
    expect((await backupState(dir, NOW)).state).toBe('late')
    await write({ finishedAt: '2026-12-25T03:00:00Z', ok: true, offsite: 'failed' })
    expect(await backupState(dir, NOW)).toMatchObject({ state: 'failed', local: true })
    await write({ finishedAt: '2026-12-25T03:00:00Z', ok: false, offsite: 'off' })
    expect(await backupState(dir, NOW)).toMatchObject({ state: 'failed', local: false })
  })
})
