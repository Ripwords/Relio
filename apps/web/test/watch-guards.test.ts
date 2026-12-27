import { readFileSync } from 'node:fs'
import { rulesFor } from '@relio/tax-rules'
import { beforeAll, beforeEach, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { namesAct, taxLinks } from '../server/lib/official-pages'
import { lawOf, reviewLaw, watchLaw } from '../server/services/rule-law'
import { lhdnNotice, ruleUpdates, watchLhdn, watchRules, type GetPage } from '../server/services/rule-updates'
import { getSetting, setSetting } from '../server/services/settings'
import { emptyTables, testDb } from './db'
import { ministryPage } from './fixtures/ministry'

const fixture = (file: string) => readFileSync(`test/fixtures/${file}`, 'utf8')
const en = fixture('reliefs-en.html')
const ms = fixture('reliefs-ms.html')
const list = fixture('lhdn-budget-page.html')
const clauses = fixture('finance-clauses.txt')
const title = fixture('finance-act-2025.txt').split('Kewangan 3')[0]!.replaceAll('2025', '2026').replaceAll('874', '890')
const rules = rulesFor(2027)!
const now = new Date('2027-01-04T12:00Z')
const news = (day = '2027-01-04') => ruleUpdates(db, day)
const wait = async () => {}
const ok = (text: string) => ({ status: 200, text, location: null })
let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(() => emptyTables(db))

const law = (text: string, label = 'New: Finance Act 2026 (Act 890)') => watchLaw(db, async url =>
  ok(url.endsWith('.txt') ? '' : url.endsWith('.pdf') ? title + text : list.replace('<ul>', `<ul><a href="/act.pdf">${label}</a>`)), wait, async bytes => new TextDecoder().decode(bytes), now)

it('requires the number and title together on the cover', () => {
  expect(namesAct('Act 891\nFinance Act 2026\nAmending Act 890', 2026, 890)).toBe(false)
})

it.each([
  clauses.replace('RM12,000 instead of RM9,000', 'RM11,000 instead of RM12,000'),
  clauses.replace('self and dependent relatives', 'unrelated costs'),
  clauses.replace('RM150.', 'RM151.'),
  clauses.replace('at 18%', 'at 19%'),
  clauses.replace('From RM150,000 at 25%', ''),
  clauses.replace('assessment 2027', 'assessment 2028'),
  clauses.replace('postnatal care', 'other courses'),
  clauses.replace('shall be RM300.', 'shall not be RM300.'),
  clauses + '\n14. The deduction for sports shoes shall be RM200.',
])('holds incomplete or conflicting amendments %#', async (text) => {
  expect((await law(text)).became).toEqual([])
  expect((await news()).reviews[0]?.missing.length).toBeGreaterThan(0)
  expect(await lawOf(db, rules)).toBeNull()
})

it('one review per revision, reversible, with stale submissions rejected', async () => {
  await law(clauses, 'Finance (No. 2) Act 2026 (Act 890)')
  const [first] = (await news()).reviews
  expect(first?.missing.join(' ')).toMatch(/second/)
  await law(clauses.replace('RM150.', 'RM120.'))
  const { reviews } = await news()
  expect(reviews).toHaveLength(1)
  expect(reviews[0]?.verified.join(' ')).toContain('12,000')
  expect(reviews[0]?.missing.join(' ')).toContain('150')
  await expect(reviewLaw(db, 2027, first!.token, true)).rejects.toThrow()
  await reviewLaw(db, 2027, reviews[0]!.token, true)
  expect(await lawOf(db, rules)).toMatchObject({ method: 'owner' })
  expect(await lawOf(db, { ...rules, revision: rules.revision + 1 })).toBeNull()
  await reviewLaw(db, 2027, reviews[0]!.token, false)
  expect(await lawOf(db, rules)).toBeNull()
  expect((await news()).reviews[0]?.confirmed).toBe(false)
})

it('rechecks old automatic findings even when the list is down and recovers on a strict match', async () => {
  await setSetting(db, 'rulesLaw:2027', JSON.stringify({ act: rules.law!.act, revision: rules.revision, number: 890,
    url: 'https://www.hasil.gov.my/act.pdf', assentOn: '2026-12-27', gazettedOn: '2026-12-31', seenOn: '2027-01-02' }))
  await watchLaw(db, async () => ok('maintenance'), wait, undefined, now)
  expect(await lawOf(db, rules)).toBeNull()
  expect((await news()).reviews[0]?.reverted).toBe(true)
  expect((await law(clauses)).became).toEqual([2027])
  expect((await news()).reviews).toEqual([])
})

const table = (text: string, moved = false) => watchLhdn(db, async url => url.endsWith('.txt') ? ok('')
  : moved && !url.endsWith('/new') ? { status: 302, location: '/new', text: '' } : ok(text), wait, now)

it.each([
  en.replace('Assessment 2025', 'Assessment 2024'), en.replace('Assessment 2025', 'Assessment 2026'),
  en.replace('9,000', ''), en.replace('9,000', '9,000</td><td>RM100'), en.replace('Individual and dependent relatives', 'Something else'),
  en.replace('Amount (RM)', 'Name'), en.replace('</table>', '') + ms, en + en.replace('9,000', '3,000'),
  en.slice(0, en.indexOf('<tr><td>2')) + '</tbody></table>', en.replace('<td>9,000', '<td rowspan="2">9,000'),
])('quarantines an unreliable first reading %#', async (bad) => {
  expect((await table(bad)).state).toBe('failed')
  expect((await news()).problem?.reason).toBeTruthy()
  expect(JSON.parse((await getSetting(db, 'lhdnWatch'))!).years).toEqual([])
})

it('accepts Malay, keeps both full rows, and blocks drafting during quarantine', async () => {
  expect((await table(ms + ms)).state).toBe('ok')
  const changed = ms.replace('RM6,000', 'RM5,000')
  expect((await table(changed, true)).added).toBe(1)
  const [notice] = (await news()).notices
  expect(notice?.title).toContain('amount')
  expect(notice?.changes[0]?.before?.name).toContain('RM6,000')
  expect(notice?.changes[0]?.after?.name).toContain('RM5,000')
  expect(await lhdnNotice(db, notice!.id)).toMatchObject({ year: 2025, url: 'https://www.hasil.gov.my/new' })
  await table('captcha')
  await expect(lhdnNotice(db, notice!.id)).rejects.toThrow()
  expect((await table(changed)).added).toBe(0)
  expect((await news()).problem).toBeNull()
})

it('distinguishes decimal values and ignores cosmetic zeros', async () => {
  await table(en)
  expect((await table(en.replace('3,000', '3,000.00'))).added).toBe(0)
  expect((await table(en.replace('3,000', '30.00'))).added).toBe(1)
})

it.each([403, 429])('shares robots and a host stop after %i', async status => {
  const visits: string[] = []
  const { runWatch, watchDue } = await import('../server/services/rule-watch')
  const get: GetPage = async url => {
    visits.push(url)
    return url.endsWith('.txt') ? ok('') : { ...ok(''), status }
  }
  expect(await watchDue(db, now)).toBe(true)
  await runWatch(db, get, wait, now)
  for (const host of ['hasil', 'mof']) expect(visits.filter(v => v.includes(host))).toHaveLength(2)
  expect((await news()).sources.every(s => s.attempted && s.outcome === 'refused')).toBe(true)
  expect(await watchDue(db, now)).toBe(false)
  expect(await watchDue(db, new Date('2027-01-11T12:00Z'))).toBe(true)
})

it('ages successful and never-started watches', async () => {
  await news()
  expect((await news('2027-03-31')).law.watch?.blind).toBe(true)
  await watchLaw(db, async url => ok(url.endsWith('.txt') ? '' : list), wait, undefined, now)
  expect((await news('2027-03-31')).law.watch?.blind).toBe(true)
})

it('recognises an employee scheme and a renamed link, rejects HTTP 200 error pages', async () => {
  const link = '<a href="/portal/pdf/cukai/dasar-terkini/esos.pdf">Additional Flexibility Tax Treatment Of Employee Share Option Scheme (ESOS)</a>'
  expect(taxLinks(link, 'https://www.mof.gov.my/portal/en')).toHaveLength(1)
  const check = (name: string) => watchRules(db, async url => ok(url.endsWith('.txt') ? '' : name
    ? ministryPage(`<a href="/doc">${name}</a>`, url.endsWith('en')) : '<main>Maintenance</main>'), wait, now)
  expect((await check('Belanjawan 2027')).added).toBe(0)
  expect((await check('BELANJAWAN  2027')).added).toBe(0)
  expect((await check('Belanjawan 2028')).added).toBe(1)
  expect((await check('Revised publication')).added).toBe(1)
  expect((await check('')).state).toBe('failed')
})

it('dismisses and restores a group without dismissing a later notice', async () => {
  const { changeDismissal } = await import('../server/services/rule-updates')
  await table(en)
  await table(en.replace('9,000', '9,500').replace('7,000', '7,500'))
  const group = (await news()).notices.map(n => n.id)
  expect(group).toHaveLength(2)
  await changeDismissal(db, group, true)
  expect((await news()).notices).toEqual([])
  await changeDismissal(db, group, false)
  expect((await news()).notices).toHaveLength(2)
})

it('queues one catch-up after a missed Monday and resumes a running check after a restart', async () => {
  const { queueWatch, runWatch } = await import('../server/services/rule-watch')
  const { createJobs } = await import('../server/services/jobs')
  const visits: string[] = []
  const get: GetPage = async url => {
    visits.push(url)
    return url.endsWith('.txt') ? ok('') : url.includes('bajet') ? ok(list) : ok(en)
  }
  const jobs = createJobs(db, 'fictional-key-for-testing-the-watcher', { 'rule-watch': {
    lane: 'watch', onRestart: 'resume', canStop: false, about: () => ({ kind: 'rule-watch' }),
    run: async () => { await runWatch(db, get, wait, now); return null },
  } })
  await Promise.all([queueWatch(db, jobs, now), queueWatch(db, jobs, now)])
  await jobs.idle()
  expect(visits.filter(v => v.endsWith('robots.txt'))).toHaveLength(2)
  await queueWatch(db, jobs, now)
  await jobs.idle()
  expect(visits.filter(v => v.endsWith('robots.txt'))).toHaveLength(2)
  await setSetting(db, 'ruleCheck:acts', JSON.stringify({ due: now.toISOString(), outcome: 'running' }))
  await jobs.add('rule-watch', null, {}, { state: 'running' })
  expect((await jobs.recover()).resumed).toBe(1)
  await jobs.idle()
  expect(visits.filter(v => v.endsWith('robots.txt'))).toHaveLength(4)
})

it('does not accept a replacement that quotes the expected outgoing words in Act 874', async () => {
  const outgoing = fixture('finance-act-2025.txt').split('Pindaan seksyen 46').at(-1)!
    .replace('six thousand', 'twelve thousand').replace('ten thousand', 'eleven thousand')
  const unrelated = rules.law!.phrases.map(p => p.text).join('\n')
  expect((await law(`${outgoing}\n${unrelated}`)).became).toEqual([])
  expect((await news()).reviews[0]?.missing.join(' ')).toContain('12,000')
})

it('holds an unrecognised Act title even with other historical links', async () => {
  expect((await law(clauses, 'Gazette – Akta Kewangan 2026 (Akta 890)')).became).toEqual([])
  expect((await news()).reviews[0]?.missing.join(' ')).toMatch(/title/)
})

it('does not silently replace the previous list when a recent year disappears', async () => {
  const old = en.replaceAll('2025', '2024')
  await table(en + old)
  expect((await table(en)).state).toBe('failed')
  expect((await news()).problem?.reason).toContain('2024')
  expect((await table(en + old)).added).toBe(0)
})

it('does not send a second request on a fresh install before its first Monday', async () => {
  const { initialiseSchedule, watchDue } = await import('../server/services/rule-watch')
  const sunday = new Date('2027-01-03T02:00:00Z')
  await initialiseSchedule(db, sunday)
  expect(await watchDue(db, sunday)).toBe(false)
  await initialiseSchedule(db, now)
  expect(await watchDue(db, now)).toBe(true)
})

it('keeps the latest successful read after a failed attempt and marks it overdue by age', async () => {
  const { runWatch } = await import('../server/services/rule-watch')
  await runWatch(db, async url => ok(url.endsWith('.txt') ? '' : url.includes('bajet') ? list : en), wait, now)
  const later = new Date('2027-02-09T00:00:00Z')
  await runWatch(db, async () => ok('Error'), wait, later)
  const statuses = (await news('2027-02-09')).sources
  expect(statuses.find(s => s.key === 'reliefs')).toMatchObject({
    attempted: later.toISOString(), succeeded: now.toISOString(), outcome: 'failed', stale: true,
  })
})

it('rejects a title borrowed from the body of another Act', () => {
  expect(namesAct('LAWS OF MALAYSIA\nAct 891\nOTHER ACT 2026\nAmending Act 890 Finance Act 2026', 2026, 890)).toBe(false)
})

it('holds two different titles for one file', async () => {
  const get: GetPage = async url => ok(url.endsWith('.txt') ? '' : url.endsWith('.pdf') ? title + clauses
    : list.replace('<ul>', '<ul><a href="/act.pdf">Finance Act 2026 (Act 890)</a><a href="/act.pdf">Finance (No. 2) Act 2026 (Act 895)</a>'))
  expect((await watchLaw(db, get, wait, async bytes => new TextDecoder().decode(bytes), now)).became).toEqual([])
  expect((await news()).reviews).toHaveLength(1)
})

it('reads an explicit substitution only in the incoming direction', async () => {
  const replacement = (from: string, to: string) => law(clauses.replace('shall be RM12,000 instead of RM9,000', `is amended by substituting for the words “${from}” the words “${to}”`))
  expect((await replacement('twelve thousand ringgit', 'eleven thousand ringgit')).became).toEqual([])
  expect((await replacement('nine thousand ringgit', 'twelve thousand ringgit')).became).toEqual([2027])
})

it('keeps the original attempt and success dates when a current installation restarts', async () => {
  const { initialiseSchedule, watchDue } = await import('../server/services/rule-watch')
  const checkedAt = '2026-12-28T12:00:00.000Z'
  await setSetting(db, 'rulesWatch', JSON.stringify({ known: [], state: 'ok', checkedAt }))
  await initialiseSchedule(db, now)
  expect(await watchDue(db, now)).toBe(true)
  expect((await news()).sources[0]).toMatchObject({ attempted: checkedAt, succeeded: checkedAt, outcome: 'ok' })
})

it('rejects a challenge with a genuine Ministry header, navigation links and footer', async () => {
  const result = await watchRules(db, async url => ok(url.endsWith('txt') ? '' :
    ministryPage('Please wait', url.endsWith('en')).replace('Home</a>', 'Home</a><a href="/tax">Income tax</a>')), wait, now)
  expect(result.state).toBe('failed')
  expect((await news()).sources.slice(0, 2).map(s => s.outcome)).toEqual(['failed', 'failed'])
})

it('sets the suspect table text aside separately and clears it on recovery', async () => {
  await table(en)
  await table(en.replace('9,000', '9,000</td><td>RM123'))
  expect(await getSetting(db, 'lhdnSuspect')).toContain('RM123')
  expect(await getSetting(db, 'lhdnWatch')).not.toContain('RM123')
  expect((await table(en)).added).toBe(0)
  expect(await getSetting(db, 'lhdnSuspect')).toBeNull()
})

it('does not reuse a review after replacement of the PDF with a different discrepancy', async () => {
  await law(clauses.replace('RM150.', 'RM140.'))
  const old = (await news()).reviews[0]!
  await law(clauses.replace('RM150.', 'RM130.'))
  await expect(reviewLaw(db, 2027, old.token, true)).rejects.toThrow()
})

it('requires review if a new numeric eligibility condition is outside the recognised clause', async () => {
  const { actFigures } = await import('../server/lib/act-figures')
  const altered = structuredClone(rules)
  altered.reliefs.find(r => r.code === 'SOCSO_OTHER')!.eligibility = { op: 'onceEveryYears', years: 3 }
  expect(actFigures(altered, title + clauses).missing.join(' ')).toContain('SOCSO')
})
