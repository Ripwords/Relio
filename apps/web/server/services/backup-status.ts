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
  /** One short line of what the provider said. Left out when it is anything else. */
  offsiteReason: z.string().min(1).max(200).regex(/^[^\n\r]+$/).nullable().catch(null).default(null),
})
/** Written after each copy that reached the place away from this server. */
const Arrived = z.object({
  at: z.string().datetime(),
  bytes: z.number().int().nonnegative().nullable().default(null),
  /** How many backups are kept there. Absent in a file an earlier version wrote. */
  copies: z.number().int().nonnegative().nullable().catch(null).default(null),
})
export type BackupStatus = z.infer<typeof Status>
const LATE_MS = 48 * 3_600_000

export type BackupState =
  | { state: 'none' }
  /** `local` is whether the backup on this server was made, whatever became of the copy away from it. */
  | { state: 'ok' | 'late' | 'failed', finishedAt: string, offsite: BackupStatus['offsite'], local: boolean }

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
  return { state: !ok || offsite === 'failed' ? 'failed' : late ? 'late' : 'ok', finishedAt, offsite, local: ok }
}

export async function offsiteRun(dir: string): Promise<Pick<OffsiteView, 'run' | 'last'>> {
  const [status, last] = await Promise.all([read(dir, 'status.json', Status), read(dir, 'offsite.json', Arrived)])
  return {
    run: status ? { finishedAt: status.finishedAt, offsite: status.offsite, ...(status.offsite === 'failed' ? { problem: status.offsiteProblem ?? 'other', reason: status.offsiteReason } : { problem: null, reason: null }) } : null,
    last,
  }
}

const Schedule = z.object({ at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), zone: z.string(), revision: z.string().length(64) })
const count = z.number().int().nonnegative().nullish()
const Entry = z.object({
  kind: z.enum(['local', 'offsite', 'read']), at: z.string().datetime(), ok: z.boolean(),
  problem: z.enum([...OFFSITE_PROBLEMS, 'local', 'missing']).nullable().catch('other'),
  seconds: count, bytes: count, removed: count, free: count,
  connected: z.string().nullable(), id: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  account: z.string().max(200).optional(),
})
export type BackupEntry = z.infer<typeof Entry>
export const backupSchedule = (dir: string) => read(dir, 'schedule.json', Schedule)

/** Never use a read test or an account label from a previous destination. */
export async function backupReport(dir: string, view: OffsiteView, noted: string | null) {
  const [schedule, entries] = await Promise.all([backupSchedule(dir), read(dir, 'history.json', Entry.array())])
  const connection = view.inEnv ? 'env' : view.destination ? String(Date.parse(view.destination.connectedAt)) : ''
  const history = (entries ?? []).filter(entry => entry.kind === 'local' || entry.connected === connection)
  const latest = history.find(entry => entry.kind === 'offsite' && entry.ok)
  const test = history.find(entry => entry.kind === 'read')
  return {
    schedule: schedule ? { at: schedule.at, zone: schedule.zone } : null,
    saved: Boolean(schedule && noted === schedule.revision),
    history, latest, test,
  }
}
