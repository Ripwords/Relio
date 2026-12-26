/** The legal form a company name ends with, which the same company prints in some places and not in others. */
const ENDINGS = new Set(['sdn', 'sendirian', 'bhd', 'berhad', 'plt', 'ltd', 'limited'])
/** In brackets: a registration number, or "(M)" for Malaysia. */
const ASIDE = /\((?:[^()]*\d[^()]*|\s*m\s*|\s*malaysia\s*)\)/g
/** The names the tax office goes by. One of them inside a longer name, such as a staff co-operative's or a tax agent's, is somebody else. */
const OFFICE = '(?:lhdnm?|hasil|irbm?|lembaga hasil dalam negeri|inland revenue board)'
/** The whole name: what it goes by, said once or in both its long and short forms, with or without the country, and then at most one of its branches. */
const LHDN = new RegExp(`^${OFFICE}(?: (?:${OFFICE}|of malaysia|malaysia))*(?: (?:cawangan|pusat bayaran|branch|payment centre) .+)?$`)

/** The key of the tax office, however a document names it. */
export const TAX_OFFICE = 'lhdn'

/** One key for every way an issuer's name is printed. Null when there is no name. */
export function issuerKey(name: string | null | undefined): string | null {
  const plain = (text: string): string => text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const whole = plain((name ?? '').normalize('NFKC').toLowerCase())
  if (!whole) return null
  if (LHDN.test(whole)) return TAX_OFFICE
  const words = plain((name ?? '').normalize('NFKC').toLowerCase().replace(ASIDE, ' ')).split(' ').filter(Boolean)
  while (words.length && ENDINGS.has(words.at(-1) ?? '')) words.pop()
  return words.join(' ') || whole
}

/** What to call each issuer: the spelling most of its documents use, and the first one seen when they tie. */
export function issuerNames(names: Iterable<string | null | undefined>): Map<string, string> {
  const seen = new Map<string, Map<string, number>>()
  for (const name of names) {
    const key = issuerKey(name)
    const spelling = name?.trim()
    if (!key || !spelling) continue
    const spellings = seen.get(key) ?? new Map<string, number>()
    spellings.set(spelling, (spellings.get(spelling) ?? 0) + 1)
    seen.set(key, spellings)
  }
  return new Map([...seen].map(([key, spellings]) => [key, [...spellings].reduce((best, next) => next[1] > best[1] ? next : best)[0]]))
}
