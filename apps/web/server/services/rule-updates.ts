import { createHash } from 'node:crypto'
import { changesSince, ruleYears, rulesFor, type RuleSet } from '@relio/tax-rules'
import { desc, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../db/client'
import { claims, incomeSources, ruleNotices, settings } from '../../db/schema'
import { CLIENT_NAME, reliefNews, reliefYears, robotsAllow, taxLinks } from '../lib/official-pages'
import { found, refuse, todayInMalaysia } from './common'
import { getSetting, setSetting } from './settings'

// ---- What the owner sees

const LHDN_EVERY_DAYS = 30
const daysAfter = (date: string, days: number): string => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)
const seenKey = (year: number): string => `seenRules:${year}`

/** Marks today's rules as known, so only later changes are news. */
async function startFrom(db: Db, today: string, all: RuleSet[]): Promise<void> {
  await db.insert(settings).values([
    { key: 'rulesSince', value: today },
    ...all.map(r => ({ key: seenKey(r.year), value: String(r.revision) })),
  ]).onConflictDoNothing()
}
const everyRuleSet = (): RuleSet[] => ruleYears().flatMap(year => rulesFor(year) ?? [])

/** The owner is asked to look only when Relio has not managed to for a month. */
async function lhdnCheck(db: Db, today: string) {
  const [byOwner, watch, since] = await Promise.all([getSetting(db, 'lhdnCheckedOn'), lhdnState(db), getSetting(db, 'rulesSince')])
  const checkedOn = [byOwner, watch?.readOn ?? null].filter(d => d !== null).sort().at(-1) ?? null
  return { checkedOn, state: watch?.state ?? null, due: today >= daysAfter(checkedOn ?? since ?? today, LHDN_EVERY_DAYS) }
}
export const markLhdnChecked = (db: Db, today: string): Promise<void> => setSetting(db, 'lhdnCheckedOn', today)

const newNotices = (db: Db) => db.select({ id: ruleNotices.id, url: ruleNotices.url, title: ruleNotices.title }).from(ruleNotices)
  .where(isNull(ruleNotices.dismissedAt)).orderBy(desc(ruleNotices.foundAt), ruleNotices.title)

export async function dismissNotice(db: Db, id: string): Promise<void> {
  found((await db.update(ruleNotices).set({ dismissedAt: new Date() }).where(eq(ruleNotices.id, id)).returning({ id: ruleNotices.id }))[0], 'page')
}

export async function ruleUpdates(db: Db, today: string) {
  await startFrom(db, today, everyRuleSet())
  const [notices, watch, lhdn, table] = await Promise.all([newNotices(db), watchState(db), lhdnCheck(db, today), lhdnState(db)])
  return {
    years: ruleYears(), notices: notices.map(n => ({ ...n, canDraft: tableFor(n, table) !== null })),
    watch: watch && { checkedAt: watch.checkedAt, state: watch.state }, lhdn,
  }
}

/** What changed in a year's rules since the owner last looked, and at most one reminder. */
export async function ruleChanges(db: Db, year: number, today: string, all = everyRuleSet()) {
  await startFrom(db, today, all)
  const rules = found(all.find(r => r.year === year), 'year')
  const [[source], [claim]] = await Promise.all([db.select({ id: incomeSources.id }).from(incomeSources).limit(1), db.select({ id: claims.id }).from(claims).limit(1)])
  if (!source && !claim) {
    // Nothing has been worked out yet, so no change can matter to them.
    await markRulesSeen(db, year, rules.revision, all)
    return { revision: rules.revision, changes: [], reminder: null }
  }
  const seen = Number(await getSetting(db, seenKey(year)))
  const reminder = (await newNotices(db)).length ? 'pages' as const : (await lhdnCheck(db, today)).due ? 'lhdn' as const : null
  return { revision: rules.revision, changes: changesSince(rules, seen), reminder }
}

export async function markRulesSeen(db: Db, year: number, revision: number, all = everyRuleSet()): Promise<void> {
  const rules = found(all.find(r => r.year === year), 'year')
  const seen = Number(await getSetting(db, seenKey(year)) ?? 0)
  await setSetting(db, seenKey(year), String(Math.max(seen, Math.min(revision, rules.revision))))
}

// ---- Weekly look at mof.gov.my and hasil.gov.my

const HOST = 'https://www.mof.gov.my'
const PAGES = ['/portal/en', '/portal/en/tax/policy-updates']
const PAUSE_MS = 5_000
const MAX_REDIRECTS = 3
const MAX_PAGE = 5_000_000

const LHDN_HOST = 'https://www.hasil.gov.my'
const LHDN_PAGE = '/en/individu/pelepasan-cukai/'

const stateSchema = z.enum(['ok', 'refused', 'failed'])
const watchSchema = z.object({ checkedAt: z.string(), state: stateSchema, known: z.array(z.string()) })
type Watch = z.infer<typeof watchSchema>
async function watchState(db: Db): Promise<Watch | null> {
  const stored = await getSetting(db, 'rulesWatch')
  return stored === null ? null : watchSchema.parse(JSON.parse(stored))
}

const lhdnSchema = z.object({
  state: stateSchema,
  /** The last day the table was read. */
  readOn: z.string().nullable(),
  years: z.array(z.object({ year: z.number(), rows: z.array(z.object({ name: z.string(), amount: z.string() })) })),
})
type LhdnWatch = z.infer<typeof lhdnSchema>
async function lhdnState(db: Db): Promise<LhdnWatch | null> {
  const stored = await getSetting(db, 'lhdnWatch')
  return stored === null ? null : lhdnSchema.parse(JSON.parse(stored))
}

export interface LhdnTable { year: number, url: string, text: string }

/** What a notice about LHDN's table of reliefs can be compared with: that year's table as last read. Null for every other notice. */
function tableFor({ url, title }: { url: string, title: string }, watch: LhdnWatch | null): LhdnTable | null {
  const [page = ''] = url.split('#')
  if (!page.startsWith(LHDN_HOST + LHDN_PAGE)) return null
  // Only the words before the first colon are ours. A relief's own name may hold another year.
  const year = Number(/^LHDN [a-z0-9 ]+ for (\d{4})(?::|$)/.exec(title)?.[1])
  const rows = watch?.years.find(y => y.year === year)?.rows
  if (!rows?.length || !rulesFor(year)) return null
  // A relief LHDN removed is only in the notice.
  return { year, url: page, text: [title, `LHDN reliefs for ${year}`, ...rows.map(r => `${r.name}: ${r.amount}`)].join('\n') }
}

export async function lhdnNotice(db: Db, id: string): Promise<LhdnTable & { title: string }> {
  const [row] = await db.select({ url: ruleNotices.url, title: ruleNotices.title }).from(ruleNotices).where(eq(ruleNotices.id, id))
  const notice = found(row, 'page')
  const table = tableFor(notice, await lhdnState(db))
  if (!table) throw refuse('Only a change in LHDN’s list of reliefs can be drafted from here. Open the page and paste its text instead.')
  return { ...table, title: notice.title }
}

export interface Page { status: number, location: string | null, text: string }
export type GetPage = (url: string) => Promise<Page>

export const getPage: GetPage = async (url) => {
  const response = await fetch(url, { redirect: 'manual', headers: { 'user-agent': `${CLIENT_NAME}/1.0` }, signal: AbortSignal.timeout(20_000) })
  const parts: Uint8Array[] = []
  let size = 0
  const reader = response.body?.getReader()
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
    size += part.value.byteLength
    if (size > MAX_PAGE) {
      await reader?.cancel()
      throw new Error('page too large')
    }
    parts.push(part.value)
  }
  return { status: response.status, location: response.headers.get('location'), text: Buffer.concat(parts).toString('utf8') }
}

class Refused extends Error {}
const REFUSALS = new Set([401, 403, 429, 451])

export interface WatchResult { state: Watch['state'], added: number }
type Wait = (ms: number) => Promise<unknown>

/** Reads pages of one site slowly, and only those its robots.txt leaves open. */
async function openSite(host: string, get: GetPage, wait: Wait): Promise<(path: string) => Promise<{ status: number, text: string, url: string }>> {
  const visit = async (url: string): Promise<Page> => {
    const page = await get(url)
    if (REFUSALS.has(page.status)) throw new Refused()
    return page
  }
  const robots = await visit(`${host}/robots.txt`)
  // No robots.txt means no limits. A server error means we do not know, so nothing is read.
  if (robots.status !== 200 && robots.status !== 404) throw new Error('robots.txt unavailable')

  return async (path) => {
    let url = new URL(path, host)
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (url.origin !== host) throw new Error('page moved to another site')
      if (robots.status === 200 && !robotsAllow(robots.text, url.pathname + url.search)) throw new Refused()
      await wait(PAUSE_MS)
      const reply = await visit(url.href)
      if (reply.status < 300 || reply.status >= 400 || !reply.location) return { status: reply.status, text: reply.text, url: url.href }
      url = new URL(reply.location, url)
    }
    throw new Error('too many redirects')
  }
}
const stateAfter = (error: unknown): Watch['state'] => error instanceof Refused ? 'refused' : 'failed'

export async function watchRules(db: Db, get: GetPage, wait: Wait, now = new Date()): Promise<WatchResult> {
  const before = await watchState(db)
  const known = new Set(before?.known)
  let state: Watch['state'] = 'ok'
  let added = 0
  try {
    const read = await openSite(HOST, get, wait)
    for (const path of PAGES) {
      const page = await read(path)
      if (page.status !== 200) {
        state = 'failed'
        continue
      }
      const links = taxLinks(page.text, page.url)
      // Everything on a page read for the first time is old news.
      const dismissedAt = known.has(path) ? null : now
      if (links.length) {
        const rows = await db.insert(ruleNotices).values(links.map(l => ({ ...l, foundAt: now, dismissedAt }))).onConflictDoNothing().returning({ id: ruleNotices.id })
        if (!dismissedAt) added += rows.length
      }
      known.add(path)
    }
  }
  catch (error) { state = stateAfter(error) }

  await setSetting(db, 'rulesWatch', JSON.stringify({ checkedAt: now.toISOString(), state, known: [...known] } satisfies Watch))
  return { state, added }
}

/** Compares LHDN's table of reliefs with the one read last time. The first reading is only kept. */
export async function watchLhdn(db: Db, get: GetPage, wait: Wait, now = new Date()): Promise<WatchResult> {
  const before = await lhdnState(db)
  const save = (to: Db, watch: LhdnWatch): Promise<void> => setSetting(to, 'lhdnWatch', JSON.stringify(watch))
  try {
    const page = await (await openSite(LHDN_HOST, get, wait))(LHDN_PAGE)
    const years = page.status === 200 ? reliefYears(page.text) : []
    const newest = before?.years[0]?.year
    // A page we can no longer make sense of must not pass for "nothing changed".
    if (!years.length || (newest !== undefined && !years.some(y => y.year === newest))) throw new Error('table not found')

    const today = todayInMalaysia(now)
    const news = before?.years.length ? reliefNews(before.years, years) : []
    // The part after # makes each change its own notice. The page ignores it.
    const mark = (title: string): string => createHash('sha256').update(title).digest('hex').slice(0, 12)
    await db.transaction(async (tx) => {
      if (news.length) await tx.insert(ruleNotices).values(news.map(title => ({ title, url: `${page.url}#${today}-${mark(title)}`, foundAt: now }))).onConflictDoNothing()
      await save(tx, { state: 'ok', readOn: today, years })
    })
    return { state: 'ok', added: news.length }
  }
  catch (error) {
    const state = stateAfter(error)
    await save(db, { state, readOn: before?.readOn ?? null, years: before?.years ?? [] })
    return { state, added: 0 }
  }
}
