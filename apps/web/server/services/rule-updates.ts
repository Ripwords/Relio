import { createHash } from 'node:crypto'
import { changesSince, ruleYears, rulesFor, type RuleSet } from '@relio/tax-rules'
import { desc, eq, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../db/client'
import { claims, incomeSources, ruleNotices, settings } from '../../db/schema'
import { SuspectTable, reliefNews, reliefYears, sameName, sameRow, ministryLinks, type ReliefRow } from '../lib/official-pages'
import { found, refuse, todayInMalaysia, type Tx } from './common'
import { lawNews, lawReviews } from './rule-law'
import { getSetting, setSetting } from './settings'
import { recordCheck, sourceStatus } from './watch-status'
import { siteReader, stateAfter, stateSchema, type GetPage, type Wait, type WatchState } from './site-reader'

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
  const [reviews, sources, notices, watch, lhdn, table, law] = await Promise.all([lawReviews(db, all), sourceStatus(db, today), newNotices(db), watchState(db), lhdnCheck(db, today), lhdnState(db), lawNews(db, today, all)])
  return {
    years: ruleYears(), reviews, sources, problem: table?.problem ?? null, notices: notices.map(({ changes, ...n }) => ({
      ...n, changes: rowsOf(changes)?.changes ?? [], canDraft: canDraft(changes, table),
    })),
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
  const reminder = (await newNotices(db)).length || (await lawReviews(db, all)).some(r => !r.confirmed) ? 'pages' as const
    : (await lhdnCheck(db, today)).due ? 'lhdn' as const
        : (await lawNews(db, today, all)).watch?.blind ? 'law' as const
          : (await sourceStatus(db, today)).some(s => s.stale && (s.key === 'policy' || s.key === 'ministry')) ? 'ministry' as const : null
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

const watchSchema = z.object({ checkedAt: z.string(), state: stateSchema, known: z.array(z.string()), tracked: z.record(z.array(z.string())).optional() })
type Watch = z.infer<typeof watchSchema>
async function watchState(db: Db): Promise<Watch | null> {
  const stored = await getSetting(db, 'rulesWatch')
  return stored === null ? null : watchSchema.parse(JSON.parse(stored))
}

const lhdnSchema = z.object({
  problem: z.object({ reason: z.string(), url: z.string() }).optional(),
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
const changesSchema = z.object({ source: z.literal('lhdn').optional(), year: z.number().int(), changes: z.array(z.object({ before: rowSchema.nullable(), after: rowSchema.nullable() })).min(1) })
/** The rows a notice about LHDN's table is about, as they were read when it was made. */
type NoticeRows = z.infer<typeof changesSchema>
/** Null for a notice that is not about LHDN's table, or was made before its rows were kept. */
const rowsOf = (stored: unknown): NoticeRows | null => changesSchema.safeParse(stored).data ?? null

/** LHDN's table as last read no longer shows what the notice says, so the notice is about a table that is gone. */
function superseded({ year, changes }: NoticeRows, watch: LhdnWatch | null): boolean {
  const rows = watch?.years.find(y => y.year === year)?.rows
  if (!rows || watch?.problem) return true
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
  const watch = await lhdnState(db)
  if (watch?.problem) throw refuse('Check the relief table and paste the verified text under Update from text.', 409)
  if (superseded(rows, watch)) throw refuse(SUPERSEDED, 409)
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
  const tracked = { ...before?.tracked }
  let state: WatchState = 'ok'
  let added = 0
  const site = siteReader(HOST, get, wait)
  for (const [index, path] of PAGES.entries()) {
    const source = index === 0 ? 'ministry' : 'policy'
    let result: WatchState = 'ok'
    try {
      const page = await site(path)
      if (page.status !== 200) throw new Error('page unavailable')
      const links = ministryLinks(page.text, page.url, index === 0, tracked[path] ?? [])
      tracked[path] = links.map(link => link.url)
      const normal = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
      for (const link of links) {
        const [old] = await db.select().from(ruleNotices).where(eq(ruleNotices.url, link.url))
        if (old && normal(old.title) === normal(link.title)) continue
        const dismissedAt = known.has(path) ? null : now
        const values = { ...link, foundAt: now, dismissedAt }
        await db.insert(ruleNotices).values(values).onConflictDoUpdate({ target: ruleNotices.url, set: values })
        if (!dismissedAt) added++
      }
      known.add(path)
    }
    catch (error) {
      result = stateAfter(error)
      state = result
    }
    await recordCheck(db, source, now, result)
  }
  await setSetting(db, 'rulesWatch', JSON.stringify({ checkedAt: now.toISOString(), state, tracked, known: [...known] } satisfies Watch))
  return { state, added }
}

/** Keep the last reliable baseline and the reason for setting a later reading aside. */
export async function watchLhdn(db: Db, get: GetPage, wait: Wait, now = new Date(), read = siteReader(LHDN_HOST, get, wait)): Promise<WatchResult> {
  const before = await lhdnState(db)
  const save = (to: Db, watch: LhdnWatch): Promise<void> => setSetting(to, 'lhdnWatch', JSON.stringify(watch))
  let url = LHDN_HOST + LHDN_PAGE
  let html = ''
  try {
    const page = await read(LHDN_PAGE)
    url = page.url.split('#')[0]!
    if (page.status !== 200) throw new Error('page unavailable')
    const today = todayInMalaysia(now)
    html = page.text
    const years = reliefYears(html, before?.years, Number(today.slice(0, 4)))
    const news = before?.years.length ? reliefNews(before.years.filter(y => y.year >= 2023), years) : []
    await db.transaction(async (tx) => {
      if (news.length) await tx.insert(ruleNotices).values(news.map((change) => {
        const mark = createHash('sha256').update(JSON.stringify(change)).digest('hex').slice(0, 12)
        const address = `${url}#${today}-${mark}`
        const { title, year, changes } = change
        return { title, url: address, foundAt: now, changes: { source: 'lhdn', year, changes } satisfies NoticeRows }
      })).onConflictDoNothing()
      if (before?.problem) await setSetting(tx, 'lhdnSuspect', null)
      await save(tx, { state: 'ok', readOn: today, years })
    })
    return { state: 'ok', added: news.length }
  }
  catch (error) {
    const state = stateAfter(error)
    const problem = error instanceof SuspectTable ? { reason: error.message, url } : before?.problem
    await db.transaction(async (tx) => {
      if (error instanceof SuspectTable) {
        // Keep one rejected reading apart from the trusted rows. Never pass
        // it to the browser, the draft reader or a later comparison.
        const text = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
        await setSetting(tx, 'lhdnSuspect', JSON.stringify({ url, readAt: now.toISOString(), text }))
      }
      await save(tx, { ...before, state, readOn: before?.readOn ?? null, years: before?.years ?? [], problem })
    })
    return { state, added: 0 }
  }
}

export async function changeDismissal(db: Db, ids: string[], dismiss: boolean) {
  await db.update(ruleNotices).set({ dismissedAt: dismiss ? new Date() : null }).where(inArray(ruleNotices.id, ids))
}
