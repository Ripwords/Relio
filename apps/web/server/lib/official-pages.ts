import { sameFigures } from '@relio/tax-rules'

/** Sent to government sites. Names neither this app nor its owner. */
export const CLIENT_NAME = 'page-change-checker'

const wild = (pattern: string): RegExp => {
  const end = pattern.endsWith('$')
  const body = (end ? pattern.slice(0, -1) : pattern).split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  return new RegExp(`^${body}${end ? '$' : ''}`)
}

/** Reads robots.txt as RFC 9309 does: the group naming us, else "*"; then the longest match, and Allow on a tie. */
export function robotsAllow(robots: string, path: string): boolean {
  const groups: { agents: string[], rules: { allow: boolean, pattern: string }[] }[] = []
  let naming = false
  for (const line of robots.split(/\r\n|\r|\n/)) {
    const [, key = '', value = ''] = /^\s*([a-z-]+)\s*:\s*([^#]*)/i.exec(line) ?? []
    const field = key.toLowerCase()
    if (field === 'user-agent') {
      if (!naming) groups.push({ agents: [], rules: [] })
      groups.at(-1)?.agents.push(value.trim().toLowerCase())
      naming = true
    }
    else if (field === 'allow' || field === 'disallow') {
      naming = false
      if (value.trim()) groups.at(-1)?.rules.push({ allow: field === 'allow', pattern: value.trim() })
    }
  }
  const ours = groups.filter(g => g.agents.includes(CLIENT_NAME))
  const rules = (ours.length ? ours : groups.filter(g => g.agents.includes('*'))).flatMap(g => g.rules)
    .filter(r => wild(r.pattern).test(path))
    .sort((a, b) => b.pattern.length - a.pattern.length || Number(b.allow) - Number(a.allow))
  return rules[0]?.allow ?? true
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”' }
const decoded = (html: string): string => html.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, dec?: string, hex?: string, name?: string) => {
  if (name) return NAMED[name.toLowerCase()] ?? whole
  const code = dec ? Number(dec) : Number.parseInt(hex ?? '', 16)
  return code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : ''
})

const ABOUT_INCOME_TAX = new RegExp([
  'income tax', 'tax reliefs?', '(?:personal|individual) tax', 'cukai pendapatan', 'cukai individu', 'pelepasan cukai',
  '(?:budget|belanjawan) ?20\\d\\d', 'finance (?:\\(no\\. ?\\d\\) )?(?:bill|act)', 'tax measures', 'langkah(?:-langkah)? cukai',
  'rang undang-undang kewangan', 'akta kewangan',
].map(k => `\\b${k}\\b`).join('|'), 'i')
const MAX_TITLE = 200

export interface FoundLink { url: string, title: string }

/** Links to other government pages whose words are about personal income tax. */
export function taxLinks(html: string, page: string): FoundLink[] {
  const found = new Map<string, FoundLink>()
  for (const [, attributes = '', inner = ''] of html.matchAll(/<a\s([^>]{1,2000})>([\s\S]{0,4000}?)<\/a>/gi)) {
    const [, double, single] = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes) ?? []
    const title = decoded(inner.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
    if (!ABOUT_INCOME_TAX.test(title) || !URL.canParse(decoded(double ?? single ?? ''), page)) continue
    const url = new URL(decoded(double ?? single ?? ''), page)
    if (url.protocol !== 'https:' || url.username || url.port || !/(?:^|\.)gov\.my$/.test(url.hostname)) continue
    url.hash = ''
    if (url.href === page || found.has(url.href)) continue
    found.set(url.href, { url: url.href, title: title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE - 1)}…` : title })
  }
  return [...found.values()]
}

// ---- LHDN's table of reliefs

export interface ReliefRow { name: string, amount: string }
export interface ReliefYear { year: number, rows: ReliefRow[] }

const plain = (html: string): string => decoded(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()

/** The first table under each "Year of Assessment" heading, newest year first. */
export function reliefYears(html: string): ReliefYear[] {
  const found = new Map<number, ReliefRow[]>()
  let year: number | null = null
  for (const [, heading, table = ''] of html.matchAll(/>\s*Year of Assessment (\d{4})\b|<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    if (heading) {
      year = Number(heading)
      continue
    }
    if (year === null || found.has(year)) continue
    const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].flatMap(([, row = '']) => {
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(([, cell = '']) => plain(cell))
      const [, name, amount = ''] = cells
      return name ? [{ name, amount }] : []
    })
    if (rows.length) found.set(year, rows)
  }
  return [...found].map(([y, rows]) => ({ year: y, rows })).sort((a, b) => b.year - a.year)
}

/** Ignores capitals, spaces and punctuation, so tidying up the page is not news. Figures are compared by what they are worth. */
const same = (text: string): string => sameFigures(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
/** The same row of LHDN's table, however it is spaced and punctuated. */
export const sameRow = (a: ReliefRow, b: ReliefRow): boolean => same(a.name) === same(b.name) && same(a.amount) === same(b.amount)
export const sameName = (a: ReliefRow, b: ReliefRow): boolean => same(a.name) === same(b.name)
const MAX_NAME = 80
const short = (name: string): string => name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1).trimEnd()}…` : name
const MAX_LISTED = 5

/** One row as it was and as it is. `before` is null for a new row, `after` for one that is gone. */
export interface RowChange { before: ReliefRow | null, after: ReliefRow | null }
/** What a person should look at, in words, with the rows it is about exactly as they were read. */
export interface ReliefNews { title: string, year: number, changes: RowChange[] }

/** Years LHDN has taken down are not news. */
export function reliefNews(before: ReliefYear[], after: ReliefYear[]): ReliefNews[] {
  return after.flatMap(({ year, rows }): ReliefNews[] => {
    const old = before.find(b => b.year === year)?.rows
    if (!old) return [{ title: `LHDN has published its reliefs for ${year}`, year, changes: rows.map(r => ({ before: null, after: r })) }]
    const gone = old.filter(o => !rows.some(r => sameRow(o, r)))
    const fresh = rows.filter(r => !old.some(o => sameRow(o, r)))
    const take = (match: (o: ReliefRow) => boolean): ReliefRow | undefined => {
      const i = gone.findIndex(match)
      return i < 0 ? undefined : gone.splice(i, 1)[0]
    }
    const news: ReliefNews[] = []
    const say = (title: string, was: ReliefRow | null, now: ReliefRow | null): void => { news.push({ title, year, changes: [{ before: was, after: now }] }) }
    const unmatched = fresh.filter((r) => {
      const was = take(o => sameName(o, r))
      if (was) say(`LHDN changed an amount for ${year}: ${short(r.name)}, from ${was.amount || 'nothing'} to ${r.amount || 'nothing'}`, was, r)
      return !was
    })
    for (const r of unmatched) {
      const start = same(r.name).slice(0, 20)
      const was = take(o => same(o.name).startsWith(start))
      if (!was) say(`LHDN added a relief for ${year}: ${short(r.name)}${r.amount && `, ${r.amount}`}`, null, r)
      else if (same(was.amount) === same(r.amount)) say(`LHDN changed the wording for ${year}: ${short(r.name)}`, was, r)
      else say(`LHDN changed the wording and amount for ${year}: ${short(r.name)}, from ${was.amount || 'nothing'} to ${r.amount || 'nothing'}`, was, r)
    }
    for (const o of gone) say(`LHDN removed a relief for ${year}: ${short(o.name)}`, o, null)
    return news.length > MAX_LISTED ? [{ title: `LHDN changed ${news.length} reliefs for ${year}`, year, changes: news.flatMap(n => n.changes) }] : news
  })
}

// ---- The Act that makes a Budget law

/** A Finance Act as LHDN's Budget page lists it. `second`: a "(No. 2)" Act of that year. */
export interface FinanceAct { year: number, number: number | null, second: boolean, url: string }

const ACT_NAME = /^(?:Akta Kewangan\s*(\(No\.?\s*\d+\))?|Finance\s*(\(No\.?\s*\d+\))?\s*Act)\s*(\d{4})(?!\d)(?:\s*\((?:Akta|Act)\s*(\d+)\))?/i

/** Every link whose words start with a Finance Act's name, in the page's order. Bills and minutes are not Acts. */
export function financeActs(html: string, page: string): FinanceAct[] {
  const found = new Map<string, FinanceAct>()
  for (const [, attributes = '', inner = ''] of html.matchAll(/<a\s([^>]{1,2000})>([\s\S]{0,4000}?)<\/a>/gi)) {
    const [, double, single] = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes) ?? []
    const [name, bm, en, year, number] = ACT_NAME.exec(plain(inner)) ?? []
    if (!name || !URL.canParse(decoded(double ?? single ?? ''), page)) continue
    const url = new URL(decoded(double ?? single ?? ''), page)
    url.hash = ''
    if (url.protocol !== 'https:' || url.username || url.port || found.has(url.href)) continue
    found.set(url.href, { year: Number(year), number: number ? Number(number) : null, second: Boolean(bm ?? en), url: url.href })
  }
  return [...found.values()]
}

const MONTHS = [
  ['januari', 'january'], ['februari', 'february'], ['mac', 'march'], ['april'], ['mei', 'may'], ['jun', 'june'],
  ['julai', 'july'], ['ogos', 'august'], ['september'], ['oktober', 'october'], ['november'], ['disember', 'december'],
]
/** The date after a label on an Act's second page, in Malay or English. Null unless it is a real day. */
function dateAfter(text: string, labels: string[]): string | null {
  const label = labels.map(l => l.split(' ').join('\\s+')).join('|')
  const [, day, name = '', year] = new RegExp(`(?:${label})[\\s.…]*(\\d{1,2})\\s+(\\p{L}+)\\s+(\\d{4})(?!\\d)`, 'iu').exec(text) ?? []
  const month = MONTHS.findIndex(names => names.includes(name.toLowerCase()))
  if (month < 0) return null
  const date = new Date(Date.UTC(Number(year), month, Number(day)))
  return date.getUTCMonth() === month && date.getUTCDate() === Number(day) ? date.toISOString().slice(0, 10) : null
}

export interface ActDates { assentOn: string | null, gazettedOn: string | null }

/** When an Act was assented to and when it was published in the Gazette, as its own text says. */
export const actDates = (text: string): ActDates => ({
  assentOn: dateAfter(text, ['Tarikh Perkenan Diraja', 'Date of Royal Assent']),
  gazettedOn: dateAfter(text, ['Tarikh penyiaran dalam Warta', 'Date of publication in the Gazette']),
})

/** Text from a PDF breaks lines anywhere and may space out the letters of a word, so it is compared without spaces or capitals. */
const squashed = (text: string): string => text.toLowerCase().replace(/\s+/g, '')

/** Whether a file's own words say it is that year's Finance Act with that number. */
export function namesAct(text: string, year: number, number: number): boolean {
  const all = squashed(text)
  return new RegExp(`(?:aktakewangan|financeact)${year}(?!\\d)`).test(all) && new RegExp(`(?:akta|act)${number}(?!\\d)`).test(all)
}

/** Words before an amount that make it part of a larger one, as in "twenty-two thousand" for "two thousand". */
const LARGER = /(?:-|and|hundred|thousand|million|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)$/

/** Whether an Act's text holds a phrase such as "twelve thousand ringgit", standing on its own. */
export function hasPhrase(text: string, phrase: string): boolean {
  const all = squashed(text)
  const wanted = squashed(phrase)
  for (let at = all.indexOf(wanted); at >= 0; at = all.indexOf(wanted, at + 1)) {
    if (!LARGER.test(all.slice(Math.max(0, at - 10), at))) return true
  }
  return false
}
