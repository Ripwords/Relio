import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

/** Written by the backup container after every run. */
const Status = z.object({
  finishedAt: z.string().datetime(),
  ok: z.boolean(),
  offsite: z.enum(['off', 'ok', 'failed']),
})
export type BackupStatus = z.infer<typeof Status>
const LATE_MS = 48 * 3_600_000

export type BackupState =
  | { state: 'none' }
  | { state: 'ok' | 'late' | 'failed', finishedAt: string, offsite: BackupStatus['offsite'] }

export async function backupState(dir: string, now = new Date()): Promise<BackupState> {
  const text = await readFile(join(dir, 'status.json'), 'utf8').catch(() => null)
  if (text === null) return { state: 'none' }
  let value: unknown
  try { value = JSON.parse(text) }
  catch { return { state: 'none' } }
  const parsed = Status.safeParse(value)
  if (!parsed.success) return { state: 'none' }
  const { finishedAt, ok, offsite } = parsed.data
  const late = now.getTime() - Date.parse(finishedAt) > LATE_MS
  return { state: !ok || offsite === 'failed' ? 'failed' : late ? 'late' : 'ok', finishedAt, offsite }
}
