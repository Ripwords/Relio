import type { TakenPay } from '~~/server/services/payslips'
import type { PayGap, PayLine } from '~~/shared/pay-levels'

/**
 * Records the pay a job's payslips show, exactly as the person is looking at it, in one step.
 * Undo puts the job's pay lines and bonuses back as they were.
 */
export function usePayslipPay(act: ReturnType<typeof useAct>['act']) {
  const toast = useToast()
  return async function takePay(source: { id: string, name: string }, year: number, seen: { lines: PayLine[] } | { gap: PayGap }, what: string): Promise<boolean> {
    let taken: TakenPay | undefined
    if (!await act(async () => { taken = await send<TakenPay>(`/api/income/${source.id}/pay`, 'POST', { year, ...seen }) })) return false
    const [id, back] = [`payslip-pay-${source.id}-${Date.now()}`, taken]
    toast.add({ id, title: 'Pay updated from your payslips', description: endSentence(`${what}, for ${source.name}`), color: 'success', icon: 'i-lucide-check', duration: 10_000, actions: [{
      label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const,
      onClick: () => { toast.remove(id); if (back) void act(() => send(`/api/income/${source.id}/pay`, 'PUT', { ...back }), 'Put back as it was') },
    }] })
    return true
  }
}
