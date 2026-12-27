import { readFile } from 'node:fs/promises'
import { rulesFor, type RuleSet } from '@relio/tax-rules'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { ruleNotices } from '../db/schema'
import { robotsAllow, taxLinks } from '../server/lib/official-pages'
import { addSource } from '../server/services/income'
import { addTaxpayer } from '../server/services/people'
import {
  dismissNotice, lhdnNotice, markLhdnChecked, markRulesSeen, ruleChanges, ruleUpdates, watchLhdn, watchRules,
  type GetPage, type Page,
} from '../server/services/rule-updates'
import { getSetting } from '../server/services/settings'
import { emptyTables, testDb } from './db'

const YEAR = 2026
const TODAY = '2026-12-25'
let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(() => emptyTables(db))

const rules = rulesFor(YEAR)!

describe('telling the owner', () => {
  const next = rules.revision + 1
  const raised = (revision: number, changes: string[], from: RuleSet = rules): RuleSet =>
    ({ ...from, revision, changes, earlier: [...from.earlier ?? [], { revision: from.revision, changes: from.changes }] })
  const withIncome = async () => {
    const { id } = await addTaxpayer(db, { name: 'Aina', birthDate: null, gender: null })
    await addSource(db, { personId: id, kind: 'employment', name: 'Job', startDate: '2026-01-01', isRegular: true })
  }

  it('explains a rule change once, and never goes back', async () => {
    await withIncome()
    expect((await ruleChanges(db, YEAR, TODAY, [rules])).changes).toEqual([])
    const second = raised(next, ['Lifestyle went up.'])
    const third = raised(next + 1, ['Sports went up.'], second)
    expect((await ruleChanges(db, YEAR, TODAY, [second])).changes).toEqual(['Lifestyle went up.'])
    expect(await ruleChanges(db, YEAR, TODAY, [third])).toEqual({ revision: next + 1, changes: ['Lifestyle went up.', 'Sports went up.'], reminder: null })
    await markRulesSeen(db, YEAR, 99, [third])
    expect(await getSetting(db, `seenRules:${YEAR}`)).toBe(String(next + 1))
    await markRulesSeen(db, YEAR, 1, [third])
    expect((await ruleChanges(db, YEAR, TODAY, [third])).changes).toEqual([])
  })

  it('says nothing to someone who has recorded nothing', async () => {
    await ruleChanges(db, YEAR, TODAY, [rules])
    const second = raised(next, ['Lifestyle went up.'])
    expect(await ruleChanges(db, YEAR, '2027-12-25', [second])).toEqual({ revision: next, changes: [], reminder: null })
    await withIncome()
    expect((await ruleChanges(db, YEAR, TODAY, [second])).changes).toEqual([])
  })

  it('asks for a look at LHDN’s site once a month', async () => {
    await withIncome()
    const due = async (day: string) => (await ruleUpdates(db, day)).lhdn.due
    expect(await due('2026-01-01')).toBe(false)
    expect(await due('2026-01-30')).toBe(false)
    expect(await due('2026-01-31')).toBe(true)
    expect((await ruleChanges(db, YEAR, '2026-01-31')).reminder).toBe('lhdn')
    await markLhdnChecked(db, '2026-01-31')
    expect(await due('2026-02-28')).toBe(false)
    expect(await due('2026-03-02')).toBe(true)
  })
})

describe('the weekly look at mof.gov.my', () => {
  const HOST = 'https://www.mof.gov.my'
  const ok = (text: string): Page => ({ status: 200, location: null, text })
  const link = (n: number) => `<a href="/portal/news/${n}">Income tax news ${n}</a>`
  function site(pages: Record<string, Page>) {
    const visits: string[] = []
    const get: GetPage = async (url) => { visits.push(url); return pages[url.replace(HOST, '')] ?? { status: 404, location: null, text: '' } }
    return { visits, get }
  }
  const waits: number[] = []
  const run = (get: GetPage) => watchRules(db, get, async ms => waits.push(ms))
  const shown = async () => (await ruleUpdates(db, TODAY)).notices.map(n => n.title)
  const robots = ok('User-agent: *\nDisallow: /cache/')
  const ministry = (content: string) => ok(`<title>Ministry of Finance Official Portal</title><nav>${'<a href="/">Home</a>'.repeat(25)}</nav>${content}`)
  const policy = ok(ministry(link(1)).text.replace('Ministry of Finance Official Portal', 'Policy Updates'))

  it('treats the first look as old news and shows only what is added later', async () => {
    waits.length = 0
    const one = site({ '/robots.txt': robots, '/portal/en': ministry(link(1)), '/portal/en/tax/policy-updates': policy })
    expect(await run(one.get)).toEqual({ state: 'ok', added: 0 })
    expect(one.visits).toEqual([`${HOST}/robots.txt`, `${HOST}/portal/en`, `${HOST}/portal/en/tax/policy-updates`])
    expect(waits).toEqual([5000, 5000])
    expect(await shown()).toEqual([])
    const two = site({ '/robots.txt': robots, '/portal/en': ministry(link(1) + link(2)), '/portal/en/tax/policy-updates': policy })
    expect(await run(two.get)).toEqual({ state: 'ok', added: 1 })
    expect(await shown()).toEqual(['Income tax news 2'])
    const [notice] = (await ruleUpdates(db, TODAY)).notices
    expect(notice?.canDraft).toBe(false)
    await expect(lhdnNotice(db, notice!.id)).rejects.toThrow('paste its text')
    await dismissNotice(db, notice!.id)
    expect(await run(two.get)).toEqual({ state: 'ok', added: 0 })
    expect(await shown()).toEqual([])
    expect(await db.select().from(ruleNotices)).toHaveLength(2)
  })

  it('stops at once when refused or told to keep out', async () => {
    const refused = site({ '/robots.txt': robots, '/portal/en': { status: 403, location: null, text: '' } })
    expect((await run(refused.get)).state).toBe('refused')
    expect(refused.visits).toHaveLength(2)
    const closed = site({ '/robots.txt': ok('User-agent: *\nDisallow: /'), '/portal/en': ministry(link(1)) })
    expect((await run(closed.get)).state).toBe('refused')
    expect(closed.visits).toEqual([`${HOST}/robots.txt`])
    const unsure = site({ '/robots.txt': { status: 500, location: null, text: '' }, '/portal/en': ministry(link(1)) })
    expect((await run(unsure.get)).state).toBe('failed')
    expect(unsure.visits).toHaveLength(1)
  })

  it('never follows a redirect to another site', async () => {
    const moved = site({ '/robots.txt': robots, '/portal/en': { status: 302, location: 'https://www.hasil.gov.my/', text: '' } })
    expect((await run(moved.get)).state).toBe('failed')
    expect(moved.visits.every(v => v.startsWith(`${HOST}/`))).toBe(true)
  })

  it('survives a connection that fails', async () => {
    expect(await run(async () => { throw new Error('offline') })).toEqual({ state: 'failed', added: 0 })
    expect((await ruleUpdates(db, TODAY)).watch?.state).toBe('failed')
  })
})

describe('the weekly look at LHDN’s table of reliefs', () => {
  type Row = [name: string, amount: string]
  const table = (year: number, rows: Row[]) => `<summary><div> Year of Assessment ${year} </div></summary><table class="t"><thead><tr><th>No.</th><th>Type</th><th>Amount</th></tr></thead><tbody>${
    [...rows, ...Array.from({ length: 20 }, (_, i): Row => [`Other cost ${i}`, '100'])].map(([name, amount], i) => `<tr><td>${i + 1}</td><td>${name}</td><td>${amount}</td></tr>`).join('')}</tbody></table>`
  const base: Row[] = [['Individual and dependent relatives', '9,000'], ['Lifestyle<br /><br />Books &amp; internet', '2,500 (Restricted)'], ['Disabled individual', '7,000']]
  const site = (html: string, status = 200): GetPage => async url =>
    ({ status: url.endsWith('/robots.txt') ? 200 : status, location: null, text: url.endsWith('/robots.txt') ? 'User-agent: *\nDisallow:' : html })
  const run = (get: GetPage, day = TODAY) => watchLhdn(db, get, async () => {}, new Date(`${day}T04:00:00Z`))
  const shown = async () => (await ruleUpdates(db, TODAY)).notices.map(n => n.title)

  it('keeps the first reading and says nothing while the table stays the same', async () => {
    expect(await run(site(table(2025, base)))).toEqual({ state: 'ok', added: 0 })
    const tidied = base.map(([n, a]): Row => [n.replace('Individual and', '<strong>Individual</strong>  AND'), a])
    expect(await run(site(table(2025, tidied)))).toEqual({ state: 'ok', added: 0 })
    expect(await shown()).toEqual([])
  })

  it('names each change, even when rows move', async () => {
    await run(site(table(2025, base)))
    const next: Row[] = [['Sports', '1,000'], ['Individual and dependent relatives', '9,000'], ['Lifestyle<br />Books &amp; internet', '3,000 (Restricted)']]
    expect(await run(site(table(2026, base) + table(2025, next)))).toEqual({ state: 'ok', added: 4 })
    expect((await shown()).sort()).toEqual([
      'LHDN added a relief for 2025: Sports, 1,000',
      'LHDN changed an amount for 2025: Lifestyle Books & internet, from 2,500 (Restricted) to 3,000 (Restricted)',
      'LHDN has published its reliefs for 2026',
      'LHDN removed a relief for 2025: Disabled individual',
    ])
    expect((await run(site(table(2026, base) + table(2025, next)))).added).toBe(0)
    const { notices } = await ruleUpdates(db, TODAY)
    expect(notices.map(n => n.canDraft)).toEqual([true, true, true, true])
    const sports = notices.find(n => n.title.includes('Sports'))!
    const { year, url, text } = await lhdnNotice(db, sports.id)
    expect({ year, url }).toEqual({ year: 2025, url: sports.url.split('#')[0] })
    expect(text).toContain('Sports: 1,000')
  })

  it('tells a figure from another with the same digits, and not from itself written another way', async () => {
    const care = (amount: string): Row[] => [...base, ['Nursery fees', amount]]
    await run(site(table(2025, care('3,000 (Restricted)'))))
    for (const amount of ['3 000 (Restricted)', '3&nbsp;000 (Restricted)', '3,000.00 (Restricted)', '3,000 (restricted)']) {
      expect(await run(site(table(2025, care(amount)))), amount).toEqual({ state: 'ok', added: 0 })
    }
    expect(await run(site(table(2025, care('30.00 (Restricted)'))))).toEqual({ state: 'ok', added: 1 })
    expect(await shown()).toEqual(['LHDN changed an amount for 2025: Nursery fees, from 3,000 (restricted) to 30.00 (Restricted)'])
  })

  it('shows embedded amounts and keeps every change', async () => {
    await run(site(table(2025, base)))
    await run(site(table(2025, base.map(([n, a]): Row => [n.replace('dependent relatives', 'dependent relatives (Restricted to RM1,000)'), a]))))
    expect(await shown()).toEqual(['LHDN changed an amount for 2025: Individual and dependent relatives (Restricted to RM1,000)'])
    await run(site(table(2025, [base[0]!, ...Array.from({ length: 6 }, (_, i): Row => [`Other relief ${i}`, '1'])])))
    expect((await shown()).filter(n => n.includes('added a relief'))).toHaveLength(6)
  })

  it('never takes an unreadable page for "nothing changed", and then asks the owner', async () => {
    await addTaxpayer(db, { name: 'Aina', birthDate: null, gender: null }).then(({ id }) =>
      addSource(db, { personId: id, kind: 'employment', name: 'Job', startDate: '2026-01-01', isRegular: true }))
    await run(site(table(2025, base)), '2026-01-01')
    for (const bad of [site('<p>New design</p>'), site(table(2024, base)), site(table(2025, base), 500)]) expect(await run(bad, '2026-01-20')).toEqual({ state: 'failed', added: 0 })
    expect((await run(site('', 403), '2026-01-20')).state).toBe('refused')
    expect((await ruleUpdates(db, '2026-01-30')).lhdn).toEqual({ checkedOn: '2026-01-01', state: 'refused', due: false })
    expect((await ruleChanges(db, YEAR, '2026-01-31')).reminder).toBe('lhdn')
    // The table from before the trouble is still what the next reading is compared with.
    expect((await run(site(table(2025, base.slice(0, 2))), '2026-01-31')).added).toBe(1)
    expect((await ruleUpdates(db, '2026-01-31')).lhdn).toEqual({ checkedOn: '2026-01-31', state: 'ok', due: false })
  })
})

describe('reading an official page', () => {
  it('finds income tax links on government sites only', async () => {
    const html = await readFile(new URL('./fixtures/mof-page.html', import.meta.url), 'utf8')
    expect(taxLinks(html, 'https://www.mof.gov.my/portal/en')).toEqual([
      { url: 'https://www.mof.gov.my/portal/budget/enacted-budget2026', title: 'Enacted Budget 2026' },
      { url: 'https://belanjawan.mof.gov.my/', title: 'Belanjawan 2027' },
      { url: 'https://www.mof.gov.my/portal/news/income-tax-relief?id=1&lang=en', title: 'Income tax relief – new limits' },
    ])
  })

  it('reads robots.txt', () => {
    const txt = 'User-agent: badbot\nDisallow: /\n\nUser-agent: *\nDisallow: /tmp/ # private\nDisallow: /*.php$\nAllow: /tmp/open\nDisallow:'
    expect(robotsAllow(txt, '/portal/en')).toBe(true)
    expect(robotsAllow(txt, '/tmp/x')).toBe(false)
    expect(robotsAllow(txt, '/tmp/open')).toBe(true)
    expect(robotsAllow(txt, '/a/b.php')).toBe(false)
    expect(robotsAllow(txt, '/a/b.php?x')).toBe(true)
    expect(robotsAllow('User-agent: *\nAllow: /\n\nUser-agent: Page-Change-Checker\nDisallow: /', '/portal/en')).toBe(false)
    expect(robotsAllow('', '/')).toBe(true)
  })
})
