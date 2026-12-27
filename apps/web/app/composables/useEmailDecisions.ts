import type { KeepFoundOut } from '~~/server/services/job-kinds'
import type { FoundRef, PickOffer } from '~~/server/services/mail-search'

/**
 * Keeps and sets aside emails. Keeping is the server's from the moment it is asked: it goes on when this page is left,
 * and the activity line says how it went, with the way to undo it.
 */
export function useEmailDecisions() {
  const toast = useToast()
  const { act, busy: acting } = useAct()
  const { start, ended, active } = useJobs()
  const keeping = active(['keep-emails', 'keep-found'])
  const busy = computed(() => acting.value || !!keeping.value)
  /** How far the keeping is, for the button that started it. */
  const progress = computed(() => keeping.value ? jobProgress(keeping.value) : undefined)

  async function undo(ids: string[]): Promise<void> {
    await act(() => send('/api/emails/restore', 'POST', { ids }), 'Back on the list')
  }

  /** With thisYear given, the notice says how many files went to each year when some went to another. */
  async function decide(keep: string[], aside: string[], thisYear?: number): Promise<void> {
    let dismissed: string[] = []
    await act(async () => {
      if (aside.length) dismissed = (await send<{ ids: string[] }>('/api/emails/dismiss', 'POST', { ids: aside, skipSender: false })).ids
      if (keep.length) await start('/api/emails/keep', { ids: keep, thisYear: thisYear ?? null })
    })
    if (!dismissed.length) return
    const id = `aside-${dismissed[0]}`
    toast.add({
      id, title: `${dismissed.length} set aside`, color: 'success', icon: 'i-lucide-check', duration: 10_000,
      actions: [{ label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const, onClick: () => { toast.remove(id); void undo(dismissed) } }],
    })
  }

  /**
   * Keeps emails a search found. Their files are read as kept emails are, which is what fills a month with its payslip.
   * Returns the senders worth picking up from now on, once all are kept, or null when it could not be started.
   */
  async function keepFound(person: string, refs: FoundRef[], pay: boolean): Promise<PickOffer[] | null> {
    let id: string | undefined
    if (!await act(async () => { id = (await start('/api/emails/found', { person, refs, pay })).id }) || !id) return null
    return (await ended<KeepFoundOut>(id)).out?.offers ?? []
  }

  return { decide, keepFound, undo, act, busy, progress }
}
