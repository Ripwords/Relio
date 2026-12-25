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
