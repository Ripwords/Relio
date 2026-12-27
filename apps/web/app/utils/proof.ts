import type { ProofDocument } from '~~/server/services/proof'
import type { Support } from '~~/server/services/documents'

/** A document as a figure's row names it: who it is from first, then its day and its amount. */
export const proofName = (d: ProofDocument): string => [d.title, ...(d.date ? [day(d.date)] : []), ...(d.totalSen === null ? [] : [rm(d.totalSen)])].join(' · ')

/** The exact figure a document supports, after the income's name: "payment 9 Nov · RM 6,120". Empty for an income in general. */
export const supportFigure = ({ event }: Pick<Support, 'event'>): string =>
  event ? `${event.kind === 'cost' ? 'cost' : event.kind === 'bonus' ? 'bonus' : event.kind === 'rate' ? 'pay from' : 'payment'} ${shortDay(event.date)} · ${rm(event.amountSen)}` : ''

const SEEN = 'relio-proof-seen'
/**
 * Whether an automatic link is being seen for the first time in this browser. It is said once, with Undo, and is then only the
 * document icon: what was said stays up until the page is left.
 */
export function useFirstSight() {
  const read = (): string[] => {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(SEEN) ?? '[]')
      return Array.isArray(kept) ? kept.filter((k): k is string => typeof k === 'string') : []
    }
    catch { return [] }
  }
  const before = ref<Set<string> | null>(null)
  const shown = new Set<string>()
  onMounted(() => { before.value = new Set(read()) })
  onBeforeUnmount(() => {
    if (!shown.size) return
    try { localStorage.setItem(SEEN, JSON.stringify([...new Set([...read(), ...shown])].slice(-500))) }
    catch { /* Private browsing: it is said again next time. */ }
  })
  /** True until the page is left the first time this link was on it. */
  return (key: string): boolean => {
    if (!before.value || before.value.has(key)) return false
    shown.add(key)
    return true
  }
}
