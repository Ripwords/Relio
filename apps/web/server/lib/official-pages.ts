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

/** Ignores capitals, spaces and punctuation, so tidying up the page is not news. */
const same = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const MAX_NAME = 80
const short = (name: string): string => name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1).trimEnd()}…` : name
const MAX_LISTED = 5

/** What a person should look at, in words. Years LHDN has taken down are not news. */
export function reliefNews(before: ReliefYear[], after: ReliefYear[]): string[] {
  return after.flatMap(({ year, rows }) => {
    const old = before.find(b => b.year === year)?.rows
    if (!old) return [`LHDN has published its reliefs for ${year}`]
    const exact = (a: ReliefRow, b: ReliefRow): boolean => same(a.name) === same(b.name) && same(a.amount) === same(b.amount)
    const gone = old.filter(o => !rows.some(r => exact(o, r)))
    const fresh = rows.filter(r => !old.some(o => exact(o, r)))
    const take = (match: (o: ReliefRow) => boolean): ReliefRow | undefined => {
      const i = gone.findIndex(match)
      return i < 0 ? undefined : gone.splice(i, 1)[0]
    }
    const news: string[] = []
    const unmatched = fresh.filter((r) => {
      const was = take(o => same(o.name) === same(r.name))
      if (was) news.push(`LHDN changed an amount for ${year}: ${short(r.name)}, from ${was.amount || 'nothing'} to ${r.amount || 'nothing'}`)
      return !was
    })
    for (const r of unmatched) {
      const start = same(r.name).slice(0, 20)
      const was = take(o => same(o.name).startsWith(start))
      if (!was) news.push(`LHDN added a relief for ${year}: ${short(r.name)}${r.amount && `, ${r.amount}`}`)
      else if (same(was.amount) === same(r.amount)) news.push(`LHDN changed the wording for ${year}: ${short(r.name)}`)
      else news.push(`LHDN changed the wording and amount for ${year}: ${short(r.name)}, from ${was.amount || 'nothing'} to ${r.amount || 'nothing'}`)
    }
    news.push(...gone.map(o => `LHDN removed a relief for ${year}: ${short(o.name)}`))
    return news.length > MAX_LISTED ? [`LHDN changed ${news.length} reliefs for ${year}`] : news
  })
}
