import { readFileSync } from 'node:fs'
import { rulesFor, type RuleSet } from '@relio/tax-rules'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { actDates, financeActs, hasPhrase, namesAct } from '../server/lib/official-pages'
import { fileYear } from '../server/services/filing'
import { addSource } from '../server/services/income'
import { addTaxpayer } from '../server/services/people'
import { lawOf, watchLaw } from '../server/services/rule-law'
import { dismissNotice, markLhdnChecked, ruleChanges, ruleUpdates } from '../server/services/rule-updates'
import { rulesInUse } from '../server/services/rules'
import { getSetting } from '../server/services/settings'
import type { GetPage, Page } from '../server/services/site-reader'
import { yearView } from '../server/services/year'
import { lawWaiting } from '../app/utils/rules'
import { emptyTables, testDb } from './db'

const HOST = 'https://www.hasil.gov.my'
const LIST = '/en/perundangan/bajet/'
const FILE = '/wp-content/uploads/Akta-Kewangan-2026-Akta-890.pdf'
const YEAR = 2027
const provisional = rulesFor(YEAR)!

/** LHDN's Budget page as read on 27 Dec 2026, trimmed to Budgets 2026 to 2023. */
const page = readFileSync('test/fixtures/lhdn-budget-page.html', 'utf8')
/** Text of the 2025 Act's file on that page: its first pages and the section on reliefs. */
const act2025 = readFileSync('test/fixtures/finance-act-2025.txt', 'utf8')

let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(() => emptyTables(db))

describe('reading LHDN’s Budget page', () => {
  it('finds each Finance Act with its year, number and file', () => {
    expect(financeActs(page, HOST + LIST)).toEqual([
      { year: 2025, number: 874, second: false, url: `${HOST}/wp-content/uploads/Akta-Kewangan-2025-Akta-874.pdf` },
      { year: 2024, number: null, second: false, url: `${HOST}/wp-content/uploads/Akta-Kewangan-2024_Bajet-2025.pdf` },
      { year: 2023, number: null, second: false, url: `${HOST}/wp-content/uploads/Akta-Kewangan-2023-Bajet-2024.pdf` },
      { year: 2023, number: 845, second: false, url: `${HOST}/wp-content/uploads/Akta-Kewangan-2023-Akta-845_Bajet-2023pdf.pdf` },
    ])
  })
  it('reads English names and a second Act, and leaves out Bills and minutes', () => {
    const html = [
      '<a href="/a.pdf">Finance Act 2026 (Act 890) <span>(1 MB)</span></a>', '<a href="/b.pdf">Finance (No. 2) Act 2026 (Act 895)</a>',
      '<a href="/c.pdf">Akta Kewangan (No.2) 2026</a>', '<a href="/d.pdf">Akta Kewangan 2018_Bajet 2019</a>',
      '<a href="/e.pdf">RUU Kewangan 2026</a>', '<a href="/f.pdf">Finance Bill 2026</a>', '<a href="/g.pdf">Minit Sesi Dialog Akta Kewangan 2026</a>',
      '<a href="http://www.hasil.gov.my/h.pdf">Akta Kewangan 2026 (Akta 890)</a>',
    ].join('')
    expect(financeActs(html, HOST + LIST).map(a => [a.year, a.number, a.second, a.url.replace(HOST, '')])).toEqual([
      [2026, 890, false, '/a.pdf'], [2026, 895, true, '/b.pdf'], [2026, null, true, '/c.pdf'], [2018, null, false, '/d.pdf'],
    ])
  })
})

describe('reading an Act', () => {
  it('reads both dates from the 2025 Act as LHDN publishes it', () => {
    expect(actDates(act2025)).toEqual({ assentOn: '2025-12-27', gazettedOn: '2025-12-31' })
    expect(namesAct(act2025, 2025, 874)).toBe(true)
    expect(namesAct(act2025, 2025, 87)).toBe(false)
    expect(namesAct(act2025, 2026, 874)).toBe(false)
  })
  it('reads the English wording, and no date that is not one', () => {
    expect(actDates('Date of Royal Assent ... ... 24 December 2024\nDate of publication in the\nGazette ... ... ... 31 December 2024')).toEqual({ assentOn: '2024-12-24', gazettedOn: '2024-12-31' })
    expect(actDates('Tarikh Perkenan Diraja ... 31 Mei 2023\nTarikh penyiaran dalam Warta ... 31 Jun 2023')).toEqual({ assentOn: '2023-05-31', gazettedOn: null })
    expect(actDates('AKTA KEWANGAN 2025')).toEqual({ assentOn: null, gazettedOn: null })
    expect(namesAct('LAWS OF MALAYSIA\nAct 890\nFINANCE ACT 2026', 2026, 890)).toBe(true)
  })
  it('finds an amount however the lines break, and never inside a larger one', () => {
    // "limited to a maximum\nof ten thousand ringgit" is how the 2025 Act raised a relief.
    expect(hasPhrase(act2025, 'ten thousand ringgit')).toBe(true)
    expect(hasPhrase(act2025, 'maximum of ten thousand ringgit')).toBe(true)
    expect(hasPhrase(act2025, 'twelve thousand ringgit')).toBe(false)
    expect(hasPhrase('of t w e l v e  thousand\nringgit', 'twelve thousand ringgit')).toBe(true)
    expect(hasPhrase('of Twelve Thousand Ringgit', 'twelve thousand ringgit')).toBe(true)
    for (const larger of ['twenty-two thousand ringgit', 'one hundred and two thousand ringgit', 'thirty two thousand ringgit', 'two thousand five hundred ringgit']) {
      expect(hasPhrase(larger, 'two thousand ringgit'), larger).toBe(false)
    }
    expect(hasPhrase('twenty-two thousand ringgit and of two thousand ringgit', 'two thousand ringgit')).toBe(true)
  })
})

describe('the weekly look for the Act that makes a year law', () => {
  const NOW = '2027-01-04'
  const ok = (text: string): Page => ({ status: 200, location: null, text })
  const entry = (title: string, href = FILE): string => `<li><a href="${href}">${title} <span>(310.02 KB)<span></a></li>`
  const listing = (...entries: string[]): string => page.replace('<ul>', `<ul>${entries.join('')}`)
  const phrases = provisional.law!.phrases
  /** The 2025 Act as LHDN published it, renamed and redated, with the words a 2026 Act would hold. */
  const act = ({ words = phrases.map(p => p.text), assent = '28 Disember 2026', gazette = '31 Disember 2026', number = 890 } = {}): string =>
    `${act2025.replaceAll('2025', '2026').replaceAll('874', String(number)).replace('31 Disember 2026', gazette).replace('27 Disember 2026', assent)
    }\n${words.map(w => `perkataan “limited to a maximum of ${w.replace(' ', '\n')}”;`).join('\n')}`
  function site(pages: Record<string, Page | Error>) {
    const visits: string[] = []
    const get: GetPage = async (url) => {
      visits.push(url.replace(HOST, ''))
      if (url.endsWith('/robots.txt')) return ok('User-agent: *\nDisallow:')
      const reply = pages[url.replace(HOST, '')] ?? { status: 404, location: null, text: '' }
      if (reply instanceof Error) throw reply
      return reply
    }
    return { visits, get }
  }
  const lawful = () => site({ [LIST]: ok(listing(entry('Akta Kewangan 2026 (Akta 890)'))), [FILE]: ok(act()) })
  const run = (get: GetPage, day = NOW, all?: RuleSet[]) =>
    watchLaw(db, get, async () => {}, async bytes => new TextDecoder().decode(bytes), new Date(`${day}T04:00:00Z`), all)
  const shown = async () => (await ruleUpdates(db, NOW)).notices.map(n => n.title)
  const status = async () => (await rulesInUse(db, YEAR))?.rules.status
  const waiting = { year: YEAR, act: 'Finance Act 2026', law: null }

  it('says nothing while the Act is not listed', async () => {
    // Before the first Monday there is nothing to report, however long Relio has been installed.
    expect((await ruleUpdates(db, '2026-06-01')).law).toEqual({ years: [waiting], watch: { state: null, checkedOn: null, blind: false } })
    const { get, visits } = site({ [LIST]: ok(page) })
    expect(await run(get)).toEqual({ state: 'ok', added: 0, became: [] })
    expect(visits).toEqual(['/robots.txt', LIST])
    expect(await status()).toBe('passed-not-law')
    expect(await shown()).toEqual([])
    expect((await ruleUpdates(db, NOW)).law).toEqual({ years: [waiting], watch: { state: 'ok', checkedOn: NOW, blind: false } })
  })

  it('makes the year law once the Act is listed, dated and holds every figure', async () => {
    expect(await run(lawful().get)).toEqual({ state: 'ok', added: 0, became: [YEAR] })
    const fact = { act: 'Finance Act 2026', number: 890, assentOn: '2026-12-28', gazettedOn: '2026-12-31', url: HOST + FILE, seenOn: NOW, revision: provisional.revision }
    expect(JSON.parse(await getSetting(db, `rulesLaw:${YEAR}`) ?? '')).toEqual(fact)
    expect(await status()).toBe('law')
    expect((await ruleUpdates(db, NOW)).law.years).toEqual([{ year: YEAR, act: 'Finance Act 2026', law: { number: 890, gazettedOn: '2026-12-31', url: HOST + FILE } }])
    expect(await shown()).toEqual([])
    // No figure changes: only the status does.
    const use = await rulesInUse(db, YEAR)
    expect(use?.rules).toEqual({ ...provisional, status: 'law' })
    expect(use?.shipped.status).toBe('law')
  })

  it('reads nothing more once the year is law', async () => {
    await run(lawful().get)
    const { get, visits } = lawful()
    expect(await run(get, '2027-01-11')).toEqual({ state: 'ok', added: 0, became: [] })
    expect(visits).toEqual([])
    expect(JSON.parse(await getSetting(db, `rulesLaw:${YEAR}`) ?? '').seenOn).toBe(NOW)
  })

  it('lets the year be marked as filed after, and refuses before', async () => {
    const { id } = await addTaxpayer(db, { name: 'Aina', birthDate: null, gender: null })
    await addSource(db, { personId: id, kind: 'job', name: 'Employer', startDate: '2027-01-01', endDate: null, monthlySen: 800_000 })
    const file = () => fileYear(db, { personId: id, year: YEAR, filedOn: '2028-03-01', type: 'separate' }, '2028-03-02')
    await expect(file()).rejects.toThrow('not law yet')
    const before = await yearView(db, id, YEAR, '2028-03-02')
    expect([before.rules.status, before.filing]).toEqual(['passed-not-law', null])
    await run(lawful().get)
    const after = await yearView(db, id, YEAR, '2028-03-02')
    expect([after.rules.status, after.filing]).toEqual(['law', 'open'])
    expect(after.confirmed.taxSen).toBe(before.confirmed.taxSen)
    await file()
    expect((await yearView(db, id, YEAR, '2028-03-02')).filed).toMatchObject({ version: 1 })
  })

  it.each([
    ['listed without an Act number', listing(entry('Akta Kewangan 2026 Bajet 2027')), null, 'LHDN lists Finance Act 2026, but it is listed without its Act number. The 2027 rules stay provisional.'],
    ['a second Finance Act for the year', listing(entry('Akta Kewangan 2026 (Akta 890)'), entry('Akta Kewangan (No. 2) 2026 (Akta 895)', '/no2.pdf')), null, 'LHDN lists Finance Act 2026, but more than one Finance Act is listed for 2026. The 2027 rules stay provisional.'],
    ['two files under the same name', listing(entry('Akta Kewangan 2026 (Akta 890)'), entry('Akta Kewangan 2026 Bajet 2027', '/other.pdf')), null, 'LHDN lists Finance Act 2026, but more than one Finance Act is listed for 2026. The 2027 rules stay provisional.'],
    ['a file on another site', listing(entry('Akta Kewangan 2026 (Akta 890)', 'https://lom.agc.gov.my/act-890.pdf')), null, 'LHDN lists Finance Act 2026 (Act 890), but its file is on another site. The 2027 rules stay provisional.'],
    ['a scan with no text', null, ok('  '), 'LHDN lists Finance Act 2026 (Act 890), but its file has no text to read. The 2027 rules stay provisional.'],
    ['a file that is another Act', null, ok(act({ number: 891 })), 'LHDN lists Finance Act 2026 (Act 890), but its file is not that Act. The 2027 rules stay provisional.'],
    ['no dates', null, ok(act().replace(/Tarikh[^\n]*\n/g, '')), 'LHDN lists Finance Act 2026 (Act 890), but its file gives no Royal Assent date; its file gives no Gazette date. The 2027 rules stay provisional.'],
    ['a Gazette date still to come', null, ok(act({ gazette: '5 Februari 2027' })), 'LHDN lists Finance Act 2026 (Act 890), but its Gazette date, 5 Feb 2027, has not come yet. The 2027 rules stay provisional.'],
    ['a Gazette date before the assent', null, ok(act({ assent: '31 Disember 2026', gazette: '30 Disember 2026' })), 'LHDN lists Finance Act 2026 (Act 890), but its dates are out of order. The 2027 rules stay provisional.'],
    ['a figure missing', null, ok(act({ words: phrases.slice(1).map(p => p.text) })), `LHDN lists Finance Act 2026 (Act 890), but Relio could not find in it: ${phrases[0]!.about}. The 2027 rules stay provisional.`],
  ])('holds on %s, and says so once', async (_, list, file, notice) => {
    const pages = { [LIST]: ok(list ?? listing(entry('Akta Kewangan 2026 (Akta 890)'))), ...(file && { [FILE]: file }) }
    expect(await run(site(pages).get)).toEqual({ state: 'ok', added: 1, became: [] })
    expect(await status()).toBe('passed-not-law')
    expect(await shown()).toEqual([notice])
    expect(await run(site(pages).get, '2027-01-11')).toEqual({ state: 'ok', added: 0, became: [] })
    expect(await shown()).toEqual([notice])
    // Dismissed is dismissed: the same finding a week later is not news again.
    await dismissNotice(db, (await ruleUpdates(db, NOW)).notices[0]!.id)
    expect((await run(site(pages).get, '2027-01-18')).added).toBe(0)
    expect(await shown()).toEqual([])
  })

  it('holds on a file too large to read', async () => {
    const { TooLarge } = await import('../server/services/site-reader')
    const { get } = site({ [LIST]: ok(listing(entry('Akta Kewangan 2026 (Akta 890)'))), [FILE]: new TooLarge() })
    expect(await run(get)).toEqual({ state: 'ok', added: 1, became: [] })
    expect(await shown()).toEqual(['LHDN lists Finance Act 2026 (Act 890), but its file is too large to read. The 2027 rules stay provisional.'])
  })

  it('never makes a year law from the list alone', async () => {
    const { get } = site({ [LIST]: ok(listing(entry('Akta Kewangan 2026 (Akta 890)'))) })
    expect(await run(get)).toEqual({ state: 'failed', added: 0, became: [] })
    expect(await status()).toBe('passed-not-law')
  })

  it('names a new finding, then clears what it said once the year is law', async () => {
    const early = site({ [LIST]: ok(listing(entry('Akta Kewangan 2026 (Akta 890)'))), [FILE]: ok(act({ gazette: '5 Januari 2027' })) })
    await run(early.get)
    await run(site({ [LIST]: ok(listing(entry('Akta Kewangan 2026 (Akta 890)'))), [FILE]: ok(act({ gazette: '5 Januari 2027', words: [] })) }).get)
    expect(await shown()).toHaveLength(2)
    expect((await run(early.get, '2027-01-05')).became).toEqual([YEAR])
    expect(await shown()).toEqual([])
    expect((await rulesInUse(db, YEAR))?.law).toMatchObject({ gazettedOn: '2027-01-05' })
  })

  it('takes a refusal, an error or a changed page for a check that did not work, never for "not yet"', async () => {
    await addTaxpayer(db, { name: 'Aina', birthDate: null, gender: null }).then(({ id }) =>
      addSource(db, { personId: id, kind: 'job', name: 'Employer', startDate: '2027-01-01', endDate: null, monthlySen: 800_000 }))
    await ruleUpdates(db, '2027-01-04')
    await run(site({ [LIST]: ok(page) }).get, '2027-01-04')
    const down = [
      site({ [LIST]: ok('<main><h1>Bajet</h1><p>New design</p></main>') }), site({ [LIST]: { status: 500, location: null, text: '' } }),
      site({ [LIST]: new Error('timeout') }), site({ [LIST]: ok(listing(entry('Akta Kewangan 2026 (Akta 890)'))), [FILE]: { status: 500, location: null, text: '' } }),
    ]
    for (const { get } of down) expect(await run(get, '2027-01-11')).toEqual({ state: 'failed', added: 0, became: [] })
    expect(await run(site({ [LIST]: { status: 403, location: null, text: '' } }).get, '2027-01-18')).toEqual({ state: 'refused', added: 0, became: [] })
    expect(await status()).toBe('passed-not-law')
    expect(await shown()).toEqual([])
    expect((await ruleUpdates(db, '2027-01-18')).law.watch).toEqual({ state: 'refused', checkedOn: '2027-01-04', blind: false })
    expect((await ruleChanges(db, YEAR, '2027-02-02')).reminder).toBeNull()
    // After a month without a reading, the person is told the check is blind.
    await markLhdnChecked(db, '2027-02-03')
    expect((await ruleUpdates(db, '2027-02-03')).law.watch).toEqual({ state: 'refused', checkedOn: '2027-01-04', blind: true })
    expect((await ruleChanges(db, YEAR, '2027-02-03')).reminder).toBe('law')
    await run(site({ [LIST]: ok(page) }).get, '2027-02-03')
    expect((await ruleUpdates(db, '2027-02-03')).law.watch).toEqual({ state: 'ok', checkedOn: '2027-02-03', blind: false })
    expect((await ruleChanges(db, YEAR, '2027-02-03')).reminder).toBeNull()
  })

  it('counts a check that has never worked from its first try', async () => {
    await ruleUpdates(db, '2026-06-01')
    const down = site({ [LIST]: new Error('timeout') }).get
    await run(down, '2027-01-04')
    expect((await ruleUpdates(db, '2027-02-02')).law.watch).toEqual({ state: 'failed', checkedOn: null, blind: false })
    await run(down, '2027-02-01')
    expect((await ruleUpdates(db, '2027-02-03')).law.watch).toEqual({ state: 'failed', checkedOn: null, blind: true })
  })

  it('leaves a year alone that Relio already ships as law', async () => {
    await run(lawful().get)
    const shipped: RuleSet = { ...provisional, revision: provisional.revision + 1, status: 'law' }
    expect(await lawOf(db, shipped)).toBeNull()
    const { get, visits } = lawful()
    expect(await run(get, NOW, [shipped])).toEqual({ state: 'ok', added: 0, became: [] })
    expect(visits).toEqual([])
    expect((await ruleUpdates(db, NOW, [shipped])).law).toEqual({ years: [], watch: null })
  })

  it('checks again when the provisional rules themselves change', async () => {
    await run(lawful().get)
    expect(await lawOf(db, provisional)).toMatchObject({ number: 890 })
    const next: RuleSet = { ...provisional, revision: provisional.revision + 1, law: { act: 'Finance Act 2026', phrases: [...phrases, { about: 'a new limit of RM7,000', text: 'seven thousand ringgit' }] } }
    expect(await lawOf(db, next)).toBeNull()
    expect((await ruleUpdates(db, NOW, [next])).law.years).toEqual([waiting])
    expect(await run(lawful().get, '2027-01-11', [next])).toEqual({ state: 'ok', added: 1, became: [] })
    expect(await shown()).toEqual(['LHDN lists Finance Act 2026 (Act 890), but Relio could not find in it: a new limit of RM7,000. The 2027 rules stay provisional.'])
    const full = site({ [LIST]: ok(listing(entry('Akta Kewangan 2026 (Akta 890)'))), [FILE]: ok(act({ words: next.law!.phrases.map(p => p.text) })) })
    expect((await run(full.get, '2027-01-18', [next])).became).toEqual([YEAR])
    expect(await lawOf(db, next)).toMatchObject({ revision: next.revision, seenOn: '2027-01-18' })
  })
})

describe('the line under News while a year waits for its Act', () => {
  const line = (watch: Parameters<typeof lawWaiting>[2]) => { const l = lawWaiting(2027, 'Finance Act 2026', watch); return `${l.before}[LHDN’s Budget page]${l.after}` }
  const start = 'The 2027 rules are not law yet. Every week, Relio looks for Finance Act 2026 on [LHDN’s Budget page] and treats the rules as law by itself once the Act is there.'

  it('says what Relio does and when it last looked', () => {
    expect(line({ state: null, checkedOn: null, blind: false })).toBe(start)
    expect(line(null)).toBe(start)
    expect(line({ state: 'ok', checkedOn: '2026-12-21', blind: false })).toBe(`${start} Last checked 21 Dec 2026.`)
  })

  it('says when a check did not work', () => {
    expect(line({ state: 'failed', checkedOn: '2026-12-14', blind: false })).toBe(`${start} The last check did not work. It last worked on 14 Dec 2026.`)
    expect(line({ state: 'refused', checkedOn: null, blind: false })).toBe(`${start} The last check did not work.`)
  })

  it('after a month without a look, asks the person to look and no longer says Relio will see to it', () => {
    const blind = line({ state: 'failed', checkedOn: '2026-11-23', blind: true })
    expect(blind).toBe('The 2027 rules are not law yet. Relio has not been able to read [LHDN’s Budget page] since 23 Nov 2026. Look for Finance Act 2026 there yourself. If it is listed, update Relio to get the confirmed rules.')
    expect(line({ state: 'refused', checkedOn: null, blind: true })).toContain('Relio has not been able to read [LHDN’s Budget page] for a month. Look for')
  })
})
