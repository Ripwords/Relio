import { createHash } from 'node:crypto'
import { changesSince, ruleYears, rulesFor, type RuleSet } from '@relio/tax-rules'
import { desc, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../db/client'
import { claims, incomeSources, ruleNotices, settings } from '../../db/schema'
import { reliefNews, reliefYears, sameName, sameRow, taxLinks, type ReliefRow } from '../lib/official-pages'
import { found, refuse, todayInMalaysia, type Tx } from './common'
import { lawNews } from './rule-law'
import { getSetting, setSetting } from './settings'
import { openSite, stateAfter, stateSchema, type GetPage, type Wait, type WatchState } from './site-reader'

export { getPage, type GetPage, type Page } from './site-reader'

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

const newNotices = (db: Db) => db.select({ id: ruleNotices.id, url: ruleNotices.url, title: ruleNotices.title, changes: ruleNotices.changes }).from(ruleNotices)
  .where(isNull(ruleNotices.dismissedAt)).orderBy(desc(ruleNotices.foundAt), ruleNotices.title)

export async function dismissNotice(db: Db, id: string): Promise<void> {
  found((await db.update(ruleNotices).set({ dismissedAt: new Date() }).where(eq(ruleNotices.id, id)).returning({ id: ruleNotices.id }))[0], 'page')
}

export async function ruleUpdates(db: Db, today: string, all = everyRuleSet()) {
  await startFrom(db, today, all)
  const [notices, watch, lhdn, table, law] = await Promise.all([newNotices(db), watchState(db), lhdnCheck(db, today), lhdnState(db), lawNews(db, today, all)])
  return {
    years: ruleYears(), notices: notices.map(({ changes, ...n }) => ({ ...n, canDraft: canDraft(changes, table) })),
    watch: watch && { checkedAt: watch.checkedAt, state: watch.state }, lhdn, law,
  }
}

/** What changed in a year's rules since the owner last looked, and at most one reminder. */
export async function ruleChanges(db: Db, year: number, today: string, all = everyRuleSet()) {
  await startFrom(db, today, all)
  const rules = found(all.find(r => r.year === year), 'year')
  const [[source], [claim]] = await Promise.all([db.select({ id: incomeSources.id }).from(incomeSources).where(isNull(incomeSources.removedAt)).limit(1), db.select({ id: claims.id }).from(claims).limit(1)])
  if (!source && !claim) {
    // Nothing has been worked out yet, so no change can matter to them.
    await markRulesSeen(db, year, rules.revision, all)
    return { revision: rules.revision, changes: [], reminder: null }
  }
  const seen = Number(await getSetting(db, seenKey(year)))
  const reminder = (await newNotices(db)).length ? 'pages' as const
    : (await lhdnCheck(db, today)).due ? 'lhdn' as const
        : (await lawNews(db, today, all)).watch?.blind ? 'law' as const : null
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

const LHDN_HOST = 'https://www.hasil.gov.my'
const LHDN_PAGE = '/en/individu/pelepasan-cukai/'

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
async function lhdnState(db: Tx): Promise<LhdnWatch | null> {
  const stored = await getSetting(db, 'lhdnWatch')
  return stored === null ? null : lhdnSchema.parse(JSON.parse(stored))
}

const rowSchema = z.object({ name: z.string(), amount: z.string() })
const changesSchema = z.object({ year: z.number().int(), changes: z.array(z.object({ before: rowSchema.nullable(), after: rowSchema.nullable() })).min(1) })
/** The rows a notice about LHDN's table is about, as they were read when it was made. */
type NoticeRows = z.infer<typeof changesSchema>
/** Null for a notice that is not about LHDN's table, or was made before its rows were kept. */
const rowsOf = (stored: unknown): NoticeRows | null => changesSchema.safeParse(stored).data ?? null

/** LHDN's table as last read no longer shows what the notice says, so the notice is about a table that is gone. */
function superseded({ year, changes }: NoticeRows, watch: LhdnWatch | null): boolean {
  const rows = watch?.years.find(y => y.year === year)?.rows
  if (!rows) return false
  return changes.some(({ before, after }) => after ? !rows.some(r => sameRow(r, after)) : before !== null && rows.some(r => sameName(r, before)))
}
const canDraft = (stored: unknown, watch: LhdnWatch | null): boolean => {
  const rows = rowsOf(stored)
  return rows !== null && rulesFor(rows.year) !== null && !superseded(rows, watch)
}

/**
 * What a notice can be compared with: only its own rows, each on a line of its own. Never the table as it is now, which
 * may have moved on, and never the words of the notice, which are Relio's and not LHDN's.
 */
function textOf({ year, changes }: NoticeRows): string {
  const row = (r: ReliefRow): string => `${r.name}: ${r.amount || 'nothing'}`
  const part = (heading: string, lines: string[]): string[] => lines.length ? [heading, ...lines] : []
  return [
    ...part(`Changed in LHDN's list of reliefs for ${year}:`, changes.flatMap(({ before, after }) => !before || !after
      ? []
      : [
          before.amount === after.amount ? row(after) : `${after.name}: from ${before.amount || 'nothing'} to ${after.amount || 'nothing'}`,
          ...before.name === after.name ? [] : [`Before, this row read: ${before.name}`],
        ])),
    ...part(`Added to LHDN's list of reliefs for ${year}:`, changes.flatMap(({ before, after }) => after && !before ? [row(after)] : [])),
    ...part(`Removed from LHDN's list of reliefs for ${year}:`, changes.flatMap(({ before, after }) => before && !after ? [row(before)] : [])),
  ].join('\n\n')
}

export interface LhdnTable { year: number, url: string, text: string }

export const SUPERSEDED = 'LHDN’s list has changed again since this notice. Draft the change from the newest notice instead.'

export async function lhdnNotice(db: Db, id: string): Promise<LhdnTable & { title: string }> {
  const [row] = await db.select({ url: ruleNotices.url, title: ruleNotices.title, changes: ruleNotices.changes }).from(ruleNotices).where(eq(ruleNotices.id, id))
  const notice = found(row, 'page')
  const rows = rowsOf(notice.changes)
  if (!rows || !rulesFor(rows.year)) throw refuse('Only a change in LHDN’s list of reliefs can be drafted from here. Open the page and paste its text instead.')
  if (superseded(rows, await lhdnState(db))) throw refuse(SUPERSEDED, 409)
  const [page = ''] = notice.url.split('#')
  return { year: rows.year, url: page, text: textOf(rows), title: notice.title }
}

/** Whether a draft made from this notice can still be used. One made before notices kept their rows cannot. */
export async function noticeStands(db: Tx, id: string | null): Promise<boolean> {
  if (!id) return false
  const [row] = await db.select({ changes: ruleNotices.changes }).from(ruleNotices).where(eq(ruleNotices.id, id))
  const rows = rowsOf(row?.changes)
  return rows !== null && !superseded(rows, await lhdnState(db))
}

export interface WatchResult { state: WatchState, added: number }

export async function watchRules(db: Db, get: GetPage, wait: Wait, now = new Date()): Promise<WatchResult> {
  const before = await watchState(db)
  const known = new Set(before?.known)
  let state: WatchState = 'ok'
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
      if (news.length) {
        await tx.insert(ruleNotices).values(news.map(({ title, year, changes }) => ({
          title, url: `${page.url}#${today}-${mark(title)}`, foundAt: now, changes: { year, changes } satisfies NoticeRows,
        }))).onConflictDoNothing()
      }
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
