import type { Db } from '../../db/client'
import { todayInMalaysia } from './common'
import { getSetting, setSetting } from './settings'
import type { WatchState } from './site-reader'

export const sources = {
  ministry: ['Ministry of Finance', 'https://www.mof.gov.my/portal/en'],
  policy: ['Policy updates', 'https://www.mof.gov.my/portal/en/tax/policy-updates'],
  reliefs: ['LHDN reliefs', 'https://www.hasil.gov.my/en/individu/pelepasan-cukai/'],
  acts: ['Finance Acts', 'https://www.hasil.gov.my/en/perundangan/bajet/'],
} as const
export type Source = keyof typeof sources
type Status = { due: string, attempted: string | null, succeeded: string | null, outcome: WatchState | 'running' | 'confirmed' | null }

export function nextMonday(now: Date) {
  const due = new Date(now)
  due.setHours(7, 20, 0, 0)
  due.setDate(due.getDate() + (8 - due.getDay()) % 7)
  if (due <= now) due.setDate(due.getDate() + 7)
  return due.toISOString()
}

export async function sourceStatus(db: Db, today: string) {
  const since = await getSetting(db, 'rulesSince') ?? today
  const statuses = []
  for (const key of Object.keys(sources) as Source[]) {
    const raw = await getSetting(db, `ruleCheck:${key}`)
    const status: Status | null = raw && JSON.parse(raw)
    const last = status?.succeeded ? todayInMalaysia(new Date(status.succeeded)) : since
    statuses.push({ key, name: sources[key][0], url: sources[key][1], due: status?.due ?? null,
      attempted: status?.attempted ?? null, succeeded: status?.succeeded ?? null, outcome: status?.outcome ?? null,
      stale: status?.outcome !== 'confirmed' && Date.parse(today) - Date.parse(last) >= 30 * 86_400_000 })
  }
  return statuses
}

export async function recordCheck(db: Db, source: Source, now: Date, outcome: Status['outcome']) {
  const key = `ruleCheck:${source}`
  const raw = await getSetting(db, key)
  const old: Status | null = raw && JSON.parse(raw)
  const attempted = now.toISOString()
  const status: Status = { attempted, due: outcome === 'running' ? attempted : nextMonday(now), outcome,
    succeeded: outcome === 'ok' ? attempted : old?.succeeded ?? null }
  await setSetting(db, key, JSON.stringify(status))
}
