import { createHash } from 'node:crypto'
import { ruleYears, rulesFor, type RuleSet } from '@relio/tax-rules'
import { and, eq, isNull, like } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../db/client'
import { ruleNotices, settings } from '../../db/schema'
import { actDates, financeActs, hasPhrase, namesAct, type FinanceAct } from '../lib/official-pages'
import { pdfText } from '../lib/pdf-text'
import { todayInMalaysia, type Tx } from './common'
import { TooLarge, openSite, stateAfter, stateSchema, type GetPage, type Reply, type Wait, type WatchState } from './site-reader'

// ---- What is kept once a year's rules are seen to be law

const factSchema = z.object({
  act: z.string(),
  number: z.number().int(),
  assentOn: z.string().date(),
  gazettedOn: z.string().date(),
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
export async function lawOf(db: Tx, shipped: RuleSet): Promise<LawFact | null> {
  if (shipped.status === 'law') return null
  const value = await stored(db, factKey(shipped.year))
  const fact = value === null ? null : factSchema.safeParse(JSON.parse(value))
  return fact?.success && fact.data.revision === shipped.revision ? fact.data : null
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
const noticeTag = (year: number): string => `#law-${year}-`

type Verdict = { fact: Omit<LawFact, 'seenOn' | 'revision'> } | { url: string, named: string, problems: string[] } | null

/** Null while the Act is not listed. Anything listed is either proved from its own file or held with the reasons. */
async function judge(rules: Pending, acts: FinanceAct[], read: (url: string) => Promise<Reply>, readPdf: ReadPdf, today: string, list: string): Promise<Verdict> {
  const { act, phrases } = rules.law
  const year = actYear(act)
  const listed = acts.filter(a => a.year === year)
  const [entry] = listed
  if (!entry) return null
  const held = (problems: string[], one = entry): Verdict =>
    ({ url: listed.length > 1 ? list : one.url, named: listed.length > 1 || one.number === null ? act : `${act} (Act ${one.number})`, problems })
  // LHDN has listed a second Act of a year under the first one's name, so two entries are never told apart by name.
  if (listed.length > 1) return held([`more than one Finance Act is listed for ${year}`])
  if (entry.second) return held([`it is a second Finance Act for ${year}`])
  const { number } = entry
  if (number === null) return held(['it is listed without its Act number'])
  if (new URL(entry.url).origin !== HOST) return held(['its file is on another site'])

  let file: Reply
  try { file = await read(entry.url) }
  catch (error) {
    if (error instanceof TooLarge) return held(['its file is too large to read'])
    throw error
  }
  if (file.status !== 200) throw new Error('file not found')
  const text = await readPdf(file.bytes)
  if (!text || text.trim().length < MIN_TEXT) return held(['its file has no text to read'])
  if (!namesAct(text, year, number)) return held(['its file is not that Act'])

  const { assentOn, gazettedOn } = actDates(text)
  const problems: string[] = []
  if (!assentOn) problems.push('its file gives no Royal Assent date')
  if (!gazettedOn) problems.push('its file gives no Gazette date')
  else if (gazettedOn > today) problems.push(`its Gazette date, ${dayFormat.format(new Date(gazettedOn))}, has not come yet`)
  else if (assentOn && (gazettedOn < assentOn || assentOn < `${year}-01-01`)) problems.push('its dates are out of order')
  const missing = phrases.filter(p => !hasPhrase(text, p.text)).map(p => p.about)
  if (missing.length) problems.push(`Relio could not find in it: ${missing.join(', ')}`)
  if (problems.length || !assentOn || !gazettedOn) return held(problems)
  return { fact: { act, number, assentOn, gazettedOn, url: file.url } }
}

export type ReadPdf = (bytes: Uint8Array) => Promise<string | null>
export interface LawResult { state: WatchState, added: number, became: number[] }

/**
 * Looks for the Act behind each year that is not yet law. A year becomes law only on the Act's own file: its name and number,
 * both dates, and every figure Relio's rules took from the Bill. Anything less is said once, as a notice.
 */
export async function watchLaw(db: Db, get: GetPage, wait: Wait, readPdf: ReadPdf = pdfText, now = new Date(), all = bundled()): Promise<LawResult> {
  const waiting: Pending[] = []
  for (const rules of all) if (awaitsLaw(rules) && !await lawOf(db, rules)) waiting.push(rules)
  if (!waiting.length) return { state: 'ok', added: 0, became: [] }

  const today = todayInMalaysia(now)
  const before = await watchState(db)
  try {
    const read = await openSite(HOST, get, wait)
    const page = await read(BUDGET_PAGE)
    const acts = page.status === 200 ? financeActs(page.text, page.url) : []
    // A page we can no longer make sense of must not pass for "the Act is not out yet".
    if (!acts.length) throw new Error('list not found')
    const verdicts: [Pending, Verdict][] = []
    for (const rules of waiting) verdicts.push([rules, await judge(rules, acts, read, readPdf, today, page.url)])

    let added = 0
    const became: number[] = []
    await db.transaction(async (tx) => {
      for (const [rules, verdict] of verdicts) {
        if (!verdict) continue
        if ('fact' in verdict) {
          await store(tx, factKey(rules.year), JSON.stringify({ ...verdict.fact, seenOn: today, revision: rules.revision } satisfies LawFact))
          // What held it back before is no longer news.
          await tx.update(ruleNotices).set({ dismissedAt: now }).where(and(isNull(ruleNotices.dismissedAt), like(ruleNotices.url, `%${noticeTag(rules.year)}%`)))
          became.push(rules.year)
          continue
        }
        const title = `LHDN lists ${verdict.named}, but ${verdict.problems.join('; ')}. The ${rules.year} rules stay provisional.`
        // The same finding has the same address, so it is said once, and stays dismissed once dismissed.
        const rows = await tx.insert(ruleNotices).values({ title, url: `${verdict.url}${noticeTag(rules.year)}${mark(title)}`, foundAt: now })
          .onConflictDoNothing().returning({ id: ruleNotices.id })
        added += rows.length
      }
      await store(tx, 'lawWatch', JSON.stringify({ state: 'ok', readOn: today, startedOn: before?.startedOn ?? today } satisfies LawWatch))
    })
    return { state: 'ok', added, became }
  }
  catch (error) {
    const state = stateAfter(error)
    await store(db, 'lawWatch', JSON.stringify({ state, readOn: before?.readOn ?? null, startedOn: before?.startedOn ?? today } satisfies LawWatch))
    return { state, added: 0, became: [] }
  }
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
  // Before the first look there is nothing to report: the next Monday has not come yet.
  if (!watch) return { years, watch: { state: null, checkedOn: null, blind: false } }
  const blind = watch.state !== 'ok' && today >= daysAfter(watch.readOn ?? watch.startedOn, BLIND_AFTER_DAYS)
  return { years, watch: { state: watch.state, checkedOn: watch.readOn, blind } }
}
