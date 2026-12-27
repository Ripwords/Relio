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
interface Group<T> { rows: T[], repeat: Repeat | null }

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
