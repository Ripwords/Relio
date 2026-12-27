import { z } from 'zod'
import { sql } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { settings } from '../../db/schema'
import { todayInMalaysia } from './common'
import type { Jobs } from './jobs'
import { lawNews, watchLaw } from './rule-law'
import { watchLhdn, watchRules } from './rule-updates'
import { getSetting } from './settings'
import { siteReader, type GetPage, type Wait } from './site-reader'
import { nextMonday, recordCheck, sources, sourceStatus } from './watch-status'

/** Preserve the Monday cadence on upgrade. A new installation starts on its first Monday. */
export async function initialiseSchedule(db: Db, now = new Date()) {
  const last = await getSetting(db, 'rulesWatch')
  const since = await getSetting(db, 'rulesSince')
  const previous = last ? z.object({ checkedAt: z.string().datetime(), state: z.string() }).safeParse(JSON.parse(last)).data : null
  const basis = previous ? new Date(previous.checkedAt) : since ? new Date(`${since}T00:00:00`) : now
  const due = nextMonday(basis)
  await db.insert(settings).values([
    { key: 'rulesSince', value: todayInMalaysia(now) },
    ...Object.keys(sources).map((key) => {
      // The old combined success implied both Ministry pages were read.
      // An aggregate failure cannot tell us which page failed.
      const known = (key === 'ministry' || key === 'policy') && previous?.state === 'ok'
      const date = known ? previous.checkedAt : null
      return { key: `ruleCheck:${key}`, value: JSON.stringify({ due, attempted: date, outcome: known ? 'ok' : null, succeeded: date }) }
    }),
  ]).onConflictDoNothing()
}

export async function watchDue(db: Db, now: Date) {
  return (await sourceStatus(db, todayInMalaysia(now))).some(s => !s.due || Date.parse(s.due) <= now.getTime())
}

// Cron and startup use the same partial unique index on active job keys.
// Recheck the schedule after claiming the job in case another run just ended.
export async function queueWatch(db: Db, jobs: Jobs, now = new Date()) {
  if (await watchDue(db, now)) await jobs.add('rule-watch', null, {})
}

export async function runWatch(db: Db, get: GetPage, wait: Wait, now = new Date()) {
  const start = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('rules:watch', 0))`)
    if (!await watchDue(tx, now)) return false
    for (const source of ['ministry', 'policy', 'reliefs', 'acts'] as const) await recordCheck(tx, source, now, 'running')
    return true
  })
  if (!start) return
  const ministry = await watchRules(db, get, wait, now)
  const site = siteReader('https://www.hasil.gov.my', get, wait)
  const reliefs = await watchLhdn(db, get, wait, now, site)
  await recordCheck(db, 'reliefs', now, reliefs.state)
  const pending = (await lawNews(db, todayInMalaysia(now))).watch !== null
  const acts = await watchLaw(db, get, wait, undefined, now, undefined, site)
  await recordCheck(db, 'acts', now, pending ? acts.state : 'confirmed')
  console.info(`rules: ministry ${ministry.state}, reliefs ${reliefs.state}, Acts ${acts.state}`)
}
