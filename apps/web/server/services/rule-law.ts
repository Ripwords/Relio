import { createHash } from 'node:crypto'
import { ruleYears, rulesFor, type RuleSet } from '@relio/tax-rules'
import { and, eq, isNull, like, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../db/client'
import { ruleNotices, settings } from '../../db/schema'
import { actDates, financeActs, namesAct, type FinanceAct } from '../lib/official-pages'
import { actFigures } from '../lib/act-figures'
import { pdfText } from '../lib/pdf-text'
import { refuse, todayInMalaysia, type Tx } from './common'
import { TooLarge, siteReader, stateAfter, stateSchema, type GetPage, type Reply, type Wait, type WatchState } from './site-reader'

// ---- What is kept once a year's rules are seen to be law

const factSchema = z.object({
  act: z.string(),
  method: z.enum(['owner', 'clauses']).optional(),
  number: z.number().int().nullable(),
  assentOn: z.string().date().nullable(),
  gazettedOn: z.string().date().nullable(),
  url: z.string().url(),
  /** The day Relio read it. */
  seenOn: z.string().date(),
  /** The revision of Relio's own rules it was checked against. */
  revision: z.number().int(),
})
export type LawFact = z.infer<typeof factSchema>
const factKey = (year: number): string => `rulesLaw:${year}`

const stored = async (db: Tx, key: string): Promise<string | null> =>
  (await db.select({ value: settings.value }).from(settings).where(eq(settings.key, key)))[0]?.value ?? null
const store = (db: Tx, key: string, value: string) =>
  db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } })

/**
 * The Act that made a year's rules law, as Relio saw it. Null for rules shipped as law, which need no finding,
 * and for a finding made against another revision: the rules it confirmed are no longer the ones in use.
 */
async function savedFact(db: Tx, shipped: RuleSet): Promise<LawFact | null> {
  if (shipped.status === 'law') return null
  const value = await stored(db, factKey(shipped.year))
  const fact = value === null ? null : factSchema.safeParse(JSON.parse(value))
  return fact?.success && fact.data.revision === shipped.revision ? fact.data : null
}

export async function lawOf(db: Tx, shipped: RuleSet): Promise<LawFact | null> {
  const fact = await savedFact(db, shipped)
  return fact?.method ? fact : null
}

// ---- Weekly look at LHDN's Budget page

const HOST = 'https://www.hasil.gov.my'
export const BUDGET_PAGE = '/en/perundangan/bajet/'
const BLIND_AFTER_DAYS = 30
/** Less than this is a scan or an empty file, not an Act. */
const MIN_TEXT = 200

const watchSchema = z.object({
  state: stateSchema,
  /** The last day the list of Acts was read. */
  readOn: z.string().nullable(),
  /** The day of the first look, for counting how long nothing has been read. */
  startedOn: z.string(),
})
type LawWatch = z.infer<typeof watchSchema>
async function watchState(db: Tx): Promise<LawWatch | null> {
  const value = await stored(db, 'lawWatch')
  return value === null ? null : watchSchema.parse(JSON.parse(value))
}

const bundled = (): RuleSet[] => ruleYears().flatMap(year => rulesFor(year) ?? [])
type Pending = RuleSet & { law: NonNullable<RuleSet['law']> }
const awaitsLaw = (rules: RuleSet): rules is Pending => rules.status !== 'law' && rules.law !== undefined
const actYear = (act: string): number => Number(act.slice(-4))

const dayFormat = new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const mark = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 12)
const reviewKey = (year: number) => `lawReview:${year}`
const lock = (tx: Tx, year: number) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`rules:${year}`}, 0))`)
const reviewSchema = z.object({
  revision: z.number(), year: z.number(), url: z.string().url(), verified: z.array(z.string()),
  missing: z.array(z.string()), reverted: z.boolean(), token: z.string(),
})
async function reviewOf(db: Tx, rules: RuleSet) {
  const value = await stored(db, reviewKey(rules.year))
  const review = value && reviewSchema.parse(JSON.parse(value))
  return review && review.revision === rules.revision ? review : null
}

export async function lawReviews(db: Db, all: RuleSet[]) {
  const reviews = await Promise.all(all.filter(awaitsLaw).map(async (rules) => {
    const review = await reviewOf(db, rules)
    if (!review) return null
    const { revision: _revision, ...details } = review
    return { ...details, confirmed: (await lawOf(db, rules))?.method === 'owner' }
  }))
  return reviews.filter(r => r !== null)
}

/** Bind the decision to exactly the revision and evidence the person saw. */
export async function reviewLaw(db: Db, year: number, token: string, confirm: boolean) {
  const rules = rulesFor(year)
  if (!rules || !awaitsLaw(rules)) throw refuse('Open Tax rules to see the current year.', 409)
  await db.transaction(async (tx) => {
    await lock(tx, year)
    const review = await reviewOf(tx, rules)
    const fact = await lawOf(tx, rules)
    if (review?.token !== token || (confirm ? fact !== null : fact?.method !== 'owner')) {
      throw refuse('The check has changed. Reload Tax rules and check again.', 409)
    }
    // An owner can read a scan or choose between two files. Never infer
    // publication dates or an Act number from the list in that case.
    if (confirm) await store(tx, factKey(year), JSON.stringify({
      method: 'owner', revision: rules.revision, act: rules.law.act, seenOn: todayInMalaysia(),
      number: null, assentOn: null, gazettedOn: null, url: review.url,
    } satisfies LawFact))
    else await tx.delete(settings).where(eq(settings.key, factKey(year)))
  })
}

type Hold = { url: string, evidence?: string, verified: string[], missing: string[] }
type Verdict = { fact: Omit<LawFact, 'seenOn' | 'revision'> } | Hold | null
export type ReadPdf = (bytes: Uint8Array) => Promise<string | null>
export interface LawResult { state: WatchState, added: number, became: number[] }

async function judge(rules: Pending, acts: FinanceAct[], read: (url: string) => Promise<Reply>, readPdf: ReadPdf, today: string, list: string): Promise<Verdict> {
  const { act } = rules.law
  const year = actYear(act)
  const listed = acts.filter(a => a.year === year || a.year === 0)
  const [entry] = listed
  if (!entry) return null
  const verified = ['Listed on LHDN’s Budget page']
  let evidence = mark(JSON.stringify(listed))
  const held = (reason: string): Hold => ({
    url: listed.length === 1 ? entry.url : list, evidence, verified,
    missing: [reason, ...actFigures(rules, '').missing],
  })
  if (listed.length > 1) return held(`More than one possible Finance Act for ${year}.`)
  if (entry.second) return held(`This is a second Finance Act for ${year}.`)
  const { number } = entry
  if (!entry.year || number === null) return held('Check the Act’s title and number.')
  if (new URL(entry.url).origin !== HOST) return held('The file is on another site.')
  let file: Reply
  try { file = await read(entry.url) }
  catch (error) {
    if (error instanceof TooLarge) return held('The file is too large to read.')
    throw error
  }
  if (file.status !== 200) throw new Error('file not found')
  evidence = createHash('sha256').update(file.bytes).digest('hex')
  const text = await readPdf(file.bytes)
  if (!text || text.trim().length < MIN_TEXT) return held('The file has no readable text.')
  if (!namesAct(text, year, number)) return held('The title and Act number do not match.')
  verified.push(`${act} (Act ${number})`)
  const { assentOn, gazettedOn } = actDates(text)
  const figures = actFigures(rules, text)
  const missing: string[] = []
  if (!assentOn) missing.push('Royal Assent date')
  if (!gazettedOn) missing.push('Gazette date')
  else if (gazettedOn > today) missing.push(`The Gazette date, ${dayFormat.format(new Date(gazettedOn))}, has not come yet.`)
  else if (assentOn && (gazettedOn < assentOn || assentOn < `${year}-01-01`)) missing.push('The dates are out of order.')
  if (!missing.length) verified.push('Royal Assent and Gazette dates')
  verified.push(...figures.verified)
  missing.push(...figures.missing)
  if (missing.length) return { url: file.url, evidence, verified, missing }
  return { fact: { act, number, assentOn, gazettedOn, url: file.url, method: 'clauses' } }
}

export async function watchLaw(db: Db, get: GetPage, wait: Wait, readPdf: ReadPdf = pdfText, now = new Date(), all = bundled(), read = siteReader(HOST, get, wait)): Promise<LawResult> {
  const waiting: Pending[] = []
  for (const rules of all) if (awaitsLaw(rules) && !await lawOf(db, rules)) waiting.push(rules)
  if (!waiting.length) return { state: 'ok', added: 0, became: [] }
  const today = todayInMalaysia(now)
  const before = await watchState(db)
  let state: WatchState = 'ok'
  const results = new Map<number, Verdict>()
  try {
    const page = await read(BUDGET_PAGE)
    const acts = page.status === 200 ? financeActs(page.text, page.url) : []
    if (acts.filter(a => a.year > 0).length < 3 || !/<summary\b/i.test(page.text)) throw new Error('list not found')
    for (const rules of waiting) {
      const candidates = acts.filter(a => !a.year || a.year === actYear(rules.law.act))
      try { results.set(rules.year, await judge(rules, acts, read, readPdf, today, page.url)) }
      catch (error) {
        state = stateAfter(error)
        results.set(rules.year, { url: candidates.length === 1 ? candidates[0]!.url : page.url,
          verified: ['Listed on LHDN’s Budget page'], missing: ['The file could not be read.', ...actFigures(rules, '').missing] })
      }
    }
  }
  catch (error) { state = stateAfter(error) }

  let added = 0
  const became: number[] = []
  await db.transaction(async (tx) => {
    for (const rules of waiting) {
      const { year, revision } = rules
      await lock(tx, year)
      if (await lawOf(tx, rules)) continue
      const prior = await savedFact(tx, rules)
      const earlier = await reviewOf(tx, rules)
      const result = results.get(year)
      await tx.update(ruleNotices).set({ dismissedAt: now }).where(and(isNull(ruleNotices.dismissedAt), like(ruleNotices.url, `%#law-${year}-%`)))
      if (result && 'fact' in result) {
        await store(tx, factKey(year), JSON.stringify({ ...result.fact, seenOn: today, revision } satisfies LawFact))
        await tx.delete(settings).where(eq(settings.key, reviewKey(year)))
        became.push(year)
        continue
      }
      if (!result && !prior && !earlier) continue
      const details = result ?? {
        url: prior?.url ?? earlier!.url, verified: [],
        missing: ['The Act could not be verified on the latest check.', ...actFigures(rules, '').missing],
      }
      const review = { ...details, year, revision, reverted: Boolean(prior || earlier?.reverted) }
      const token = mark(JSON.stringify(review))
      if (token !== earlier?.token) added++
      await store(tx, reviewKey(year), JSON.stringify({ ...review, token }))
      if (prior) await tx.delete(settings).where(eq(settings.key, factKey(year)))
    }
    await store(tx, 'lawWatch', JSON.stringify({ state, readOn: state === 'ok' ? today : before?.readOn ?? null, startedOn: before?.startedOn ?? today } satisfies LawWatch))
  })
  return { state, added, became }
}

// ---- What the owner sees

const daysAfter = (date: string, days: number): string => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)

/**
 * Years Relio ships as not yet law: which Act each waits for, or the Act that made it law.
 * `blind`: the list has not been read for a month, so "not yet" can no longer be trusted.
 */
export async function lawNews(db: Db, today: string, all = bundled()) {
  const years = await Promise.all(all.filter(awaitsLaw).map(async (rules) => {
    const fact = await lawOf(db, rules)
    return { year: rules.year, act: rules.law.act, law: fact && { number: fact.number, gazettedOn: fact.gazettedOn, url: fact.url } }
  }))
  if (!years.some(y => !y.law)) return { years, watch: null }
  const watch = await watchState(db)
  if (!watch) return { years, watch: { state: null, checkedOn: null, blind: today >= daysAfter(await stored(db, 'rulesSince') ?? today, BLIND_AFTER_DAYS) } }
  const blind = today >= daysAfter(watch.readOn ?? watch.startedOn, BLIND_AFTER_DAYS)
  return { years, watch: { state: watch.state, checkedOn: watch.readOn, blind } }
}
