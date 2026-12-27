import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { OFFSITE_PROBLEMS, type OffsiteView } from '../../shared/offsite'

/** Written by the backup container after every run. */
const Status = z.object({
  finishedAt: z.string().datetime(),
  ok: z.boolean(),
  offsite: z.enum(['off', 'ok', 'failed']),
  /** A reason this version does not know still counts as a failure. */
  offsiteProblem: z.enum(OFFSITE_PROBLEMS).nullable().catch('other').default(null),
})
/** Written after each copy that reached the place away from this server. */
const Arrived = z.object({ at: z.string().datetime(), bytes: z.number().int().nonnegative().nullable().default(null) })
export type BackupStatus = z.infer<typeof Status>
const LATE_MS = 48 * 3_600_000

export type BackupState =
  | { state: 'none' }
  | { state: 'ok' | 'late' | 'failed', finishedAt: string, offsite: BackupStatus['offsite'] }

async function read<T extends z.ZodTypeAny>(dir: string, name: string, schema: T): Promise<z.output<T> | null> {
  const text = await readFile(join(dir, name), 'utf8').catch(() => null)
  if (text === null) return null
  let value: unknown
  try { value = JSON.parse(text) }
  catch { return null }
  return schema.safeParse(value).data ?? null
}

/** With no copy away from this server set up, what an earlier run said about one no longer counts. */
export async function backupState(dir: string, now = new Date(), offsiteOn = true): Promise<BackupState> {
  const status = await read(dir, 'status.json', Status)
  if (!status) return { state: 'none' }
  const { finishedAt, ok } = status
  const offsite = offsiteOn ? status.offsite : 'off'
  const late = now.getTime() - Date.parse(finishedAt) > LATE_MS
  return { state: !ok || offsite === 'failed' ? 'failed' : late ? 'late' : 'ok', finishedAt, offsite }
}

export async function offsiteRun(dir: string): Promise<Pick<OffsiteView, 'run' | 'last'>> {
  const [status, last] = await Promise.all([read(dir, 'status.json', Status), read(dir, 'offsite.json', Arrived)])
  return {
    run: status ? { finishedAt: status.finishedAt, offsite: status.offsite, problem: status.offsite === 'failed' ? status.offsiteProblem ?? 'other' : null } : null,
    last,
  }
}
