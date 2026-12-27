import { issuerKey } from './issuer'
import type { Sorted, Suggestion } from './suggestions'

export type GroupCandidate = Pick<Sorted, 'id' | 'reasons' | 'hold'> & Pick<Suggestion, 'code' | 'amountSen' | 'claimant' | 'childId'> & {
  year: number
  issuer: string | null
  /** The answers on offer while it still asks who it was for. Bills that ask the same question are answered together. */
  asks?: string
}
export interface Repeat {
  ids: string[]
  amountSen: number
  totalSen: number
}
/** `bills`: single bills of one issuer, at different prices, gathered under its name. */
export interface Bills { count: number, totalSen: number }
export interface Group<T> { rows: T[], repeat: Repeat | null, bills?: Bills }

export const tickState = (selected: number, total: number): boolean | 'indeterminate' =>
  selected === 0 ? false : selected === total ? true : 'indeterminate'

/** Keep the position of the first bill and every original row. A different price deserves its own decision. */
export function groupSuggestions<T>(rows: readonly T[], candidate: (row: T) => GroupCandidate | null): Group<T>[] {
  const groups: Group<T>[] = []
  const seen = new Map<string, { group: Group<T>, first: string }>()
  for (const row of rows) {
    const c = candidate(row)
    const issuer = issuerKey(c?.issuer)
    const asking = c?.hold === 'who' && c.claimant === null && !!c.asks
    if (!c || !issuer || (c.hold ? !asking : !c.claimant)) {
      groups.push({ rows: [row], repeat: null })
      continue
    }
    const key = JSON.stringify([c.year, c.code, issuer, c.amountSen, c.reasons, c.claimant, c.childId, asking ? c.asks : null])
    const match = seen.get(key)
    if (!match) {
      const group = { rows: [row], repeat: null }
      seen.set(key, { group, first: c.id })
      groups.push(group)
      continue
    }
    const { group, first } = match
    group.rows.push(row)
    group.repeat ??= { ids: [first], amountSen: c.amountSen, totalSen: c.amountSen }
    group.repeat.ids.push(c.id)
    group.repeat.totalSen += c.amountSen
  }
  return groups
}

/**
 * Three or more single bills of one issuer become one line with their total, where the first of them stood.
 * Folded repeats stay as they are, and so does a row `bill` returns null for.
 */
export function gatherIssuers<T>(groups: readonly Group<T>[], bill: (row: T) => { issuer: string | null, amountSen: number } | null, least = 3): Group<T>[] {
  const loose = new Map<string, Group<T>[]>()
  for (const group of groups) {
    const row = group.rows[0]
    const key = !group.repeat && group.rows.length === 1 && row !== undefined ? issuerKey(bill(row)?.issuer) : null
    if (key) loose.set(key, [...loose.get(key) ?? [], group])
  }
  const gathered = new Map<Group<T>, Group<T> | null>()
  for (const list of loose.values()) {
    if (list.length < least) continue
    const rows = list.flatMap(g => g.rows)
    list.forEach((g, i) => gathered.set(g, i ? null : { rows, repeat: null, bills: { count: rows.length, totalSen: rows.reduce((n, r) => n + (bill(r)?.amountSen ?? 0), 0) } }))
  }
  return groups.flatMap((g) => {
    const into = gathered.get(g)
    return into === undefined ? [g] : into ? [into] : []
  })
}
