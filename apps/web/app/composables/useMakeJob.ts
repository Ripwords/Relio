import type { SourceInYear } from '~~/server/services/income'

/** Turns side work that is paid through a payroll into a job, and offers to put it back. */
export function useMakeJob() {
  const { act, busy } = useAct()
  const toast = useToast()
  async function makeJob(source: Pick<SourceInYear, 'id' | 'name' | 'startDate' | 'events'>): Promise<boolean> {
    if (!await act(() => send(`/api/income/${source.id}/job`, 'POST'))) return false
    const costs = source.events.filter(e => e.kind === 'cost').reduce((n, e) => n + e.amountSen, 0)
    const id = `job-${source.id}-${Date.now()}`
    toast.add({ id, title: `${source.name} is now a job`, description: `Its payments are kept as pay on their dates.${costs ? ` Its costs of ${rm(costs)} are kept but no longer count, because a job has none.` : ''}`, color: 'success', icon: 'i-lucide-check', duration: 10_000, actions: [{
      label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const,
      onClick: () => { toast.remove(id); void act(() => send(`/api/income/${source.id}/side`, 'POST', { startDate: source.startDate }), 'Put back as it was') },
    }] })
    return true
  }
  return { makeJob, busy }
}
