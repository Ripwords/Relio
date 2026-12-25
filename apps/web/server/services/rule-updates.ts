import { createHash } from 'node:crypto'
import {
  changesSince, checkChanges, figureChangeSchema, figuresIn, rejectedChangeSchema, ruleYears, rulesFor, showFigure,
  type DraftFile, type FigureChange, type RejectedChange, type RuleSet,
} from '@relio/tax-rules'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../db/client'
import { claims, incomeSources, ruleDrafts, ruleNotices, settings } from '../../db/schema'
import type { AskForChanges } from '../lib/ask-model'
import { CLIENT_NAME, robotsAllow, taxLinks } from '../lib/official-pages'
import { pdfText } from '../lib/pdf-text'
import { sniff } from '../lib/sniff'
import { decryptText, encryptText } from '../utils/encryption'
import { found, refuse } from './common'
import { getSetting, setSetting } from './settings'
import { rulesOrRefuse } from './year'

// ---- Drafts from an official document

/** About 150 pages. Longer files are whole Acts, where a comparison would be costly and poor. */
const MAX_TEXT = 400_000
const MIN_TEXT = 200
const MAX_CHANGES = 100

type Draft = typeof ruleDrafts.$inferSelect
const changesOf = (d: Draft): FigureChange[] => z.array(figureChangeSchema).parse(d.changes)
const rejectedOf = (d: Draft): RejectedChange[] => z.array(rejectedChangeSchema).parse(d.rejected)

export interface NewDraft { year: number, fileName: string, bytes: Uint8Array }

export async function draftFromPdf(db: Db, secret: string, { year, fileName, bytes }: NewDraft, ask: AskForChanges): Promise<string> {
  const rules = rulesOrRefuse(year)
  if (sniff(bytes) !== 'application/pdf') throw refuse('Choose a PDF file.')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const [same] = await db.select({ id: ruleDrafts.id }).from(ruleDrafts).where(and(eq(ruleDrafts.sha256, sha256), eq(ruleDrafts.year, year)))
  if (same) return same.id

  const text = await pdfText(bytes)
  if (text === null) throw refuse('This PDF could not be opened.')
  if (text.length < MIN_TEXT) throw refuse('This PDF has too little text to read. It may be a scan. Look for a version with text you can select.')
  if (text.length > MAX_TEXT) throw refuse('This PDF is too long to compare. Look for the summary or the part about individuals.')

  const figures = figuresIn(rules).map(({ code, field, name, label, unit, value }) => ({ code, field, name, label, unit, value }))
  const drafted = z.array(figureChangeSchema).parse(await ask({ year, text, figures }))
  const { accepted, rejected } = checkChanges(rules, drafted.slice(0, MAX_CHANGES), text)
  const [row] = await db.insert(ruleDrafts).values({ year, fileName, sha256, readText: encryptText(text, secret), changes: accepted, rejected }).returning({ id: ruleDrafts.id })
  return found(row, 'draft').id
}

async function draftById(db: Db, id: string): Promise<Draft> {
  return found((await db.select().from(ruleDrafts).where(eq(ruleDrafts.id, id)))[0], 'draft')
}

/** Checked again here, because the rules may have changed since it was drafted. */
export async function approveDraft(db: Db, secret: string, id: string, leaveOut: number[] = []): Promise<void> {
  const draft = await draftById(db, id)
  if (draft.approvedAt) return
  const all = changesOf(draft)
  const { accepted, rejected } = checkChanges(rulesOrRefuse(draft.year), all.filter((_, i) => !leaveOut.includes(i)), decryptText(draft.readText, secret))
  if (rejected.length) throw refuse('The rules have changed since this was drafted. Remove it and add the PDF again.', 409)
  if (!accepted.length) throw refuse('Choose at least one change to approve.')
  const left = all.filter((_, i) => leaveOut.includes(i)).map((c): RejectedChange => ({ ...c, reason: 'You left this out.' }))
  await db.update(ruleDrafts).set({ approvedAt: new Date(), changes: accepted, rejected: [...rejectedOf(draft), ...left] })
    .where(and(eq(ruleDrafts.id, id), isNull(ruleDrafts.approvedAt)))
}

/** Carries the document's text, so the quotes can be checked again where the file is applied. */
export async function draftFile(db: Db, secret: string, id: string): Promise<DraftFile> {
  const draft = await draftById(db, id)
  if (!draft.approvedAt) throw refuse('Approve the changes first.', 409)
  return {
    format: 'relio-rule-draft', version: 1, year: draft.year, approvedAt: draft.approvedAt.toISOString(),
    document: { name: draft.fileName, sha256: draft.sha256, text: decryptText(draft.readText, secret) },
    changes: changesOf(draft),
  }
}

export async function removeDraft(db: Db, id: string): Promise<void> {
  found((await db.delete(ruleDrafts).where(eq(ruleDrafts.id, id)).returning({ id: ruleDrafts.id }))[0], 'draft')
}

function draftView(draft: Draft) {
  const rules = rulesFor(draft.year)
  const figures = rules ? figuresIn(rules) : []
  const show = (c: FigureChange) => {
    const figure = figures.find(f => f.code === c.code && f.field === c.field)
    const unit = figure?.unit ?? 'rm'
    return {
      code: c.code, field: c.field, name: (figure ?? figures.find(f => f.code === c.code))?.name ?? 'Unknown relief', label: figure?.label ?? 'unknown detail',
      from: showFigure(unit, c.old), to: showFigure(unit, c.new), quote: c.quote, current: figure?.value,
    }
  }
  const changes = changesOf(draft)
  const shown = changes.map(show)
  const inUse = changes.length > 0 && changes.every((c, i) => shown[i]?.current === c.new)
  return {
    id: draft.id, year: draft.year, fileName: draft.fileName, sha256: draft.sha256, addedAt: draft.createdAt.toISOString(),
    state: inUse ? 'inUse' as const : draft.approvedAt ? 'approved' as const : 'waiting' as const,
    changes: shown, rejected: rejectedOf(draft).map(r => ({ ...show(r), reason: r.reason })),
  }
}
export type DraftView = ReturnType<typeof draftView>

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
const everyRuleSet = (): RuleSet[] => ruleYears().map(rulesOrRefuse)

async function lhdnCheck(db: Db, today: string): Promise<{ checkedOn: string | null, due: boolean }> {
  const checkedOn = await getSetting(db, 'lhdnCheckedOn')
  const from = checkedOn ?? await getSetting(db, 'rulesSince') ?? today
  return { checkedOn, due: today >= daysAfter(from, LHDN_EVERY_DAYS) }
}
export const markLhdnChecked = (db: Db, today: string): Promise<void> => setSetting(db, 'lhdnCheckedOn', today)

const newNotices = (db: Db) => db.select({ id: ruleNotices.id, url: ruleNotices.url, title: ruleNotices.title }).from(ruleNotices)
  .where(isNull(ruleNotices.dismissedAt)).orderBy(desc(ruleNotices.foundAt), ruleNotices.title)

export async function dismissNotice(db: Db, id: string): Promise<void> {
  found((await db.update(ruleNotices).set({ dismissedAt: new Date() }).where(eq(ruleNotices.id, id)).returning({ id: ruleNotices.id }))[0], 'page')
}

export async function ruleUpdates(db: Db, today: string) {
  await startFrom(db, today, everyRuleSet())
  const [notices, drafts, watch, lhdn] = await Promise.all([
    newNotices(db), db.select().from(ruleDrafts).orderBy(desc(ruleDrafts.createdAt)), watchState(db), lhdnCheck(db, today),
  ])
  return { years: ruleYears(), notices, drafts: drafts.map(draftView), watch: watch && { checkedAt: watch.checkedAt, state: watch.state }, lhdn }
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

// ---- Weekly look at mof.gov.my

/** hasil.gov.my refuses automated visits, so it is never on this list. The owner is reminded to look instead. */
const HOST = 'https://www.mof.gov.my'
const PAGES = ['/portal/en', '/portal/tax/policy-updates']
const PAUSE_MS = 5_000
const MAX_REDIRECTS = 3
const MAX_PAGE = 5_000_000

const watchSchema = z.object({ checkedAt: z.string(), state: z.enum(['ok', 'refused', 'failed']), known: z.array(z.string()) })
type Watch = z.infer<typeof watchSchema>
async function watchState(db: Db): Promise<Watch | null> {
  const stored = await getSetting(db, 'rulesWatch')
  return stored === null ? null : watchSchema.parse(JSON.parse(stored))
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

export async function watchRules(db: Db, get: GetPage, wait: (ms: number) => Promise<unknown>, now = new Date()): Promise<WatchResult> {
  const before = await watchState(db)
  const known = new Set(before?.known)
  let state: Watch['state'] = 'ok'
  let added = 0
  let first = true
  const visit = async (url: string): Promise<Page> => {
    if (!first) await wait(PAUSE_MS)
    first = false
    const page = await get(url)
    if (REFUSALS.has(page.status)) throw new Refused()
    return page
  }

  try {
    const robots = await visit(`${HOST}/robots.txt`)
    // No robots.txt means no limits. A server error means we do not know, so nothing is read.
    if (robots.status !== 200 && robots.status !== 404) throw new Error('robots.txt unavailable')
    const allowed = (url: URL): boolean => robots.status === 404 || robotsAllow(robots.text, url.pathname + url.search)

    for (const path of PAGES) {
      let url = new URL(path, HOST)
      let page: Page | undefined
      for (let hop = 0; hop <= MAX_REDIRECTS && !page; hop++) {
        if (url.origin !== HOST) throw new Error('page moved to another site')
        if (!allowed(url)) throw new Refused()
        const reply = await visit(url.href)
        if (reply.status >= 300 && reply.status < 400 && reply.location) url = new URL(reply.location, url)
        else page = reply
      }
      if (page?.status !== 200) {
        state = 'failed'
        continue
      }
      const links = taxLinks(page.text, url.href)
      // Everything on a page read for the first time is old news.
      const dismissedAt = known.has(path) ? null : now
      if (links.length) {
        const rows = await db.insert(ruleNotices).values(links.map(l => ({ ...l, foundAt: now, dismissedAt }))).onConflictDoNothing().returning({ id: ruleNotices.id })
        if (!dismissedAt) added += rows.length
      }
      known.add(path)
    }
  }
  catch (error) { state = error instanceof Refused ? 'refused' : 'failed' }

  await setSetting(db, 'rulesWatch', JSON.stringify({ checkedAt: now.toISOString(), state, known: [...known] } satisfies Watch))
  return { state, added }
}
