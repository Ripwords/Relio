import { figuresIn, plain as plainText, sameFigures } from '@relio/tax-rules'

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
  'tax treatment', 'employee share option', 'act', 'akta', 'income tax', 'tax reliefs?', '(?:personal|individual) tax', 'cukai pendapatan', 'cukai individu', 'pelepasan cukai',
  '(?:budget|belanjawan) ?20\\d\\d', 'finance (?:\\(no\\. ?\\d\\) )?(?:bill|act)', 'tax measures', 'langkah(?:-langkah)? cukai',
  'rang undang-undang kewangan', 'akta kewangan',
].map(k => `\\b${k}\\b`).join('|'), 'i')

export interface FoundLink { url: string, title: string }

/** Links to other government pages whose words are about personal income tax. */
export function taxLinks(html: string, page: string, tracked: ReadonlySet<string> = new Set()): FoundLink[] {
  const found = new Map<string, FoundLink>()
  for (const [, attributes = '', inner = ''] of html.matchAll(/<a\s([^>]{1,2000})>([\s\S]{0,4000}?)<\/a>/gi)) {
    const [, double, single] = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes) ?? []
    const title = decoded(inner.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
    if (!title || !URL.canParse(decoded(double ?? single ?? ''), page)) continue
    const url = new URL(decoded(double ?? single ?? ''), page)
    if (url.protocol !== 'https:' || url.username || url.port || !/(?:^|\.)gov\.my$/.test(url.hostname)) continue
    url.hash = ''
    if (url.href === page || found.has(url.href) || !(ABOUT_INCOME_TAX.test(title) || tracked.has(url.href))) continue
    found.set(url.href, { url: url.href, title })
  }
  return [...found.values()]
}

/** A portal error can still show every navigation and footer link. Count
 * distinct destinations in the publication area alone (70 and 18 observed). */
export function ministryLinks(html: string, page: string, home: boolean, tracked: string[]) {
  const expected = home ? /<title>\s*Ministry of Finance Official Portal\s*<\/title>/i : /<title>\s*Policy Updates\s*<\/title>/i
  const body = /<div\b[^>]*\bid=["']sp-page-builder["'][^>]*>([\s\S]*?)\bid=["']sp-footer["']/i.exec(html)?.[1]
  if (!body || !expected.test(html) || !/<nav\b/i.test(html)) throw new Error('unexpected ministry page')
  const urls = new Set([...body.matchAll(/<a\s[^>]*?\bhref=["']([^"']+)["']/gi)].map(m => m[1]))
  if (urls.size < (home ? 30 : 10)) throw new Error('short publication list')
  const links = taxLinks(body, page, new Set(tracked))
  if (!links.length) throw new Error('missing tax links')
  return links
}

// ---- LHDN's table of reliefs

export interface ReliefRow { name: string, amount: string }
export interface ReliefYear { year: number, rows: ReliefRow[] }

const plain = (html: string): string => decoded(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()

export class SuspectTable extends Error {}

// The archived part includes conflicting copies of 2016. Only compare years
// supported by Relio. YA2025 is the latest independently observed baseline.
export function reliefYears(html: string, previous: ReliefYear[] = [], latest = new Date().getFullYear()): ReliefYear[] {
  const found = new Map<number, ReliefRow[]>()
  const headings = [...html.matchAll(/>\s*(?:Year of Assessment|Tahun Taksiran)\s+(\d{4})\s*</gi)]
  for (const [index, heading] of headings.entries()) {
    const year = Number(heading[1])
    if (year < 2023) continue
    if (year > latest) throw new SuspectTable(`Unexpected year ${year}.`)
    const section = html.slice(heading.index, headings[index + 1]?.index)
    const table = /<table\b[^>]*>([\s\S]*?)<\/table>/i.exec(section)?.[1]
    if (!table || section.match(/<table\b/gi)?.length !== 1 || /(?:rowspan|colspan)\s*=/i.test(table))
      throw new SuspectTable(`The ${year} table is incomplete or has merged cells.`)
    const lines = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    const columns = [...(lines.shift()?.[1] ?? '').matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(m => plain(m[1]!))
    if (columns.length !== 3 || !/^(No|Bil)\.?$/i.test(columns[0]!) || !/^(Individual Relief Types|Jenis Potongan Individu|Type)$/i.test(columns[1]!)
      || !/^(Amount|Amaun)( \(RM\))?$/i.test(columns[2]!)) throw new SuspectTable(`The ${year} column headings changed.`)
    if (table.match(/<tr\b/gi)?.length !== lines.length + 1 || table.match(/<td\b/gi)?.length !== lines.length * 3)
      throw new SuspectTable(`The ${year} rows no longer have three columns.`)
    const rows = lines.map((line, i) => {
      const cells = [...line[1]!.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m => plain(m[1]!))
      const [no = '', name, amount] = cells
      if (cells.length !== 3 || (no && !/^\d+[a-z]?\.?$/i.test(no)) || !name || !/\p{L}/u.test(name)
        || !amount || !/^(?:RM\s*)?\d/i.test(amount.normalize('NFKC')))
        throw new SuspectTable(`Check the name and amount in row ${i + 1} for ${year}.`)
      if (/skim simpanan pendidikan nasional/i.test(name) && [...name.matchAll(/(?:in|tahun) (20\d\d)/gi)].some(m => Number(m[1]) !== year))
        throw new SuspectTable(`The savings row and ${year} heading give different years.`)
      return { name, amount }
    })
    const old = previous.find(y => y.year === year)
    if (rows.length < Math.max(20, (old?.rows.length ?? 0) * 0.8))
      throw new SuspectTable(`Only ${rows.length} reliefs were found for ${year}.`)
    if (rows.filter(r => /^(Individual and dependent relatives|Individu dan saudara tanggungan)\b/i.test(r.name)).length !== 1)
      throw new SuspectTable(`Self relief is missing or repeated for ${year}.`)
    if (found.has(year) && JSON.stringify(found.get(year)) !== JSON.stringify(rows))
      throw new SuspectTable(`Two different tables are headed ${year}.`)
    found.set(year, rows)
  }
  for (const year of [2025, ...previous.map(r => r.year).filter(y => y >= 2023)]) {
    if (!found.has(year)) throw new SuspectTable(`The ${year} heading or table is missing.`)
  }
  return [...found].map(([year, rows]) => ({ year, rows })).sort((a, b) => b.year - a.year)
}

/** Ignores capitals, spaces and punctuation, so tidying up the page is not news. Figures are compared by what they are worth. */
const same = (text: string): string => sameFigures(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
/** The same row of LHDN's table, however it is spaced and punctuated. */
export const sameRow = (a: ReliefRow, b: ReliefRow): boolean => same(a.name) === same(b.name) && same(a.amount) === same(b.amount)
export const sameName = (a: ReliefRow, b: ReliefRow): boolean => same(a.name) === same(b.name)

const words = (text: string) => same(text).replace(/n\d+(?:p\d+)?/g, '')
const amounts = (text: string) => figuresIn(plainText(text)).map(f => f.value).join('|')

/** One row as it was and as it is. `before` is null for a new row, `after` for one that is gone. */
export interface RowChange { before: ReliefRow | null, after: ReliefRow | null }
/** What a person should look at, in words, with the rows it is about exactly as they were read. */
export interface ReliefNews { title: string, year: number, changes: RowChange[] }

/** Years LHDN has taken down are not news. */
export function reliefNews(before: ReliefYear[], after: ReliefYear[]): ReliefNews[] {
  return after.flatMap(({ year, rows }): ReliefNews[] => {
    const old = before.find(b => b.year === year)?.rows
    if (!old) return [{ year, title: `LHDN has published its reliefs for ${year}`, changes: rows.map(after => ({ before: null, after })) }]
    const gone = [...old]
    const take = (match: (o: ReliefRow) => boolean) => {
      const i = gone.findIndex(match)
      return i < 0 ? undefined : gone.splice(i, 1)[0]
    }
    const fresh = rows.filter(r => !take(o => sameRow(o, r)))
    const news: ReliefNews[] = []
    for (const r of fresh) {
      const was = take(o => words(o.name) === words(r.name)) ?? take(o => words(o.name).startsWith(words(r.name).slice(0, 24)))
      const kind = !was ? 'added a relief'
        : amounts(was.name) !== amounts(r.name) || amounts(was.amount) !== amounts(r.amount) ? 'changed an amount' : 'changed the wording'
      const title = `LHDN ${kind} for ${year}: ${r.name}${!was ? `, ${r.amount}` : was.amount !== r.amount ? `, from ${was.amount} to ${r.amount}` : ''}`
      news.push({ year, title, changes: [{ before: was ?? null, after: r }] })
    }
    for (const o of gone) news.push({ year, title: `LHDN removed a relief for ${year}: ${o.name}`, changes: [{ before: o, after: null }] })
    return news
  })
}

// ---- The Act that makes a Budget law

/** A Finance Act as LHDN's Budget page lists it. `second`: a "(No. 2)" Act of that year. */
export interface FinanceAct { year: number, number: number | null, second: boolean, url: string }

const ACT_NAME = /^(?:(?:new|baru)\s*[:–-]\s*)?(?:Akta Kewangan\s*(\(No\.?\s*\d+\))?|Finance\s*(\(No\.?\s*\d+\))?\s*Act)\s*(\d{4})(?!\d)(?:\s*\((?:Akta|Act)\s*(\d+)\))?/i

/** Every link whose words start with a Finance Act's name, in the page's order. Bills and minutes are not Acts. */
export function financeActs(html: string, page: string): FinanceAct[] {
  const found = new Map<string, FinanceAct>()
  for (const [, attributes = '', inner = ''] of html.matchAll(/<a\s([^>]{1,2000})>([\s\S]{0,4000}?)<\/a>/gi)) {
    const [, double, single] = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes) ?? []
    const [name, bm, en, year, number] = ACT_NAME.exec(plain(inner)) ?? []
    const possible = /\b(?:finance\b.*\bact|akta\s+kewangan|act\s+\d{3}|akta\s+\d{3})\b/i.test(plain(inner)) && !/^(?:minit|minutes)\b/i.test(plain(inner))
    if (!(name || possible) || !URL.canParse(decoded(double ?? single ?? ''), page)) continue
    const url = new URL(decoded(double ?? single ?? ''), page)
    url.hash = ''
    if (url.protocol !== 'https:' || url.username || url.password || url.port) continue
    const entry = { year: Number(year ?? 0), number: number ? Number(number) : null, second: Boolean(bm ?? en), url: url.href }
    const old = found.get(url.href)
    // One URL under conflicting labels is not a unique identification.
    found.set(url.href, old && (old.year !== entry.year || old.number !== entry.number || old.second !== entry.second)
      ? { year: 0, number: null, second: false, url: url.href } : entry)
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
  const cover = text.slice(0, 350).replace(/\s+/g, ' ').trim()
  const pair = /^(?:(?:kewangan|finance) 1 )?(?:(?:undang-undang malaysia|laws of malaysia) )?(?:akta|act) (\d+) (?:akta kewangan|finance act) (\d{4})\b/i.exec(cover)
  return pair?.[1] === String(number) && pair[2] === String(year)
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
