import type { ConfirmManyResult, Confirmed } from '~~/server/services/claims'
import type { Sorted } from '~~/shared/suggestions'

/**
 * The ticks over a list of suggested claims, the one press that confirms what is ticked, and its Undo.
 * A tick only chooses. Nothing counts until the press, and a claim that is held back cannot be ticked.
 */
export function useConfirmMany(personId: () => string, sorted: () => readonly Sorted[]) {
  const { act, busy } = useAct()
  const toast = useToast()
  /** Only what the person ticked or unticked themselves. The rest follow how each claim is sorted now. */
  const chosen = ref<Record<string, boolean>>({})
  const isTicked = (s: Sorted): boolean => !s.hold && (chosen.value[s.id] ?? s.ticked)
  const ticked = computed(() => sorted().filter(isTicked).map(s => s.id))
  function tick(ids: readonly string[], on: boolean): void {
    chosen.value = { ...chosen.value, ...Object.fromEntries(ids.map(id => [id, on])) }
  }
  /** What the last press confirmed, and the claims it had to leave. They stay in the list, named first. */
  const outcome = shallowRef<{ confirmed: number, left: string[] } | null>(null)

  async function undo(confirmed: Confirmed[]): Promise<void> {
    let result: { undone: string[], changed: string[] } | undefined
    const done = await act(async () => { result = await send('/api/claims/confirm-undo', 'POST', { personId: personId(), confirmed }) })
    if (!done || !result) return
    outcome.value = null
    const kept = result.changed.length
    toast.add({ title: undoneLine(result.undone.length, kept), color: kept ? 'warning' : 'success', icon: kept ? 'i-lucide-circle-alert' : 'i-lucide-check', duration: kept ? 15_000 : 2500 })
  }

  async function confirm(ids: readonly string[] = ticked.value): Promise<void> {
    if (!ids.length) return
    let result: ConfirmManyResult | undefined
    const done = await act(async () => { result = await send('/api/claims/confirm-many', 'POST', { personId: personId(), claimIds: ids }) })
    if (!done || !result) return
    const { confirmed } = result
    const removed = result.left.filter(l => l.reason === 'gone').length
    const left = result.left.filter(l => l.reason !== 'gone').map(l => l.id)
    outcome.value = { confirmed: confirmed.length, left }
    const id = `confirm-${Date.now()}`
    toast.add({
      id, title: confirmedLine(confirmed.length, left.length).replace(/:$/, ''), description: removed ? `${removed} ${removed === 1 ? 'was' : 'were'} already removed.` : undefined,
      color: confirmed.length ? 'success' : 'warning', icon: confirmed.length ? 'i-lucide-check' : 'i-lucide-circle-alert', duration: 15_000,
      actions: confirmed.length
        ? [{ label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const, onClick: () => { toast.remove(id); void undo(confirmed) } }]
        : [],
    })
  }
  return { busy, isTicked, ticked, tick, confirm, outcome }
}
