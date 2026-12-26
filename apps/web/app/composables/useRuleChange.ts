import type { RuleChange, RulePreview } from '~~/shared/rules'
import RulePreviewModal from '~/components/RulePreviewModal.vue'

interface Ask {
  /** The question above what the change does. */
  title: string
  action: string
  done: string
  source?: string
  /** Where to go once it is saved. */
  to?: string
}

/** Shows what a change does before saving it. A refused change says why in `problem`, and nothing typed is lost. */
export function useRuleChange(year: number) {
  const overlay = useOverlay()
  const { act, busy: saving } = useAct()
  /** The change being checked or saved, so only its own button shows it. */
  const doing = ref<RuleChange['action'] | null>(null)
  const problem = ref<string | null>(null)

  async function propose(change: RuleChange, { title, action, done, source, to }: Ask): Promise<void> {
    if (doing.value || saving.value) return
    doing.value = change.action
    problem.value = null
    try {
      const preview = await send<RulePreview>('/api/rules/preview', 'POST', { year, change })
      if (await overlay.create(RulePreviewModal, { destroyOnClose: true }).open({ title, action, preview, year }).result !== true) return
      await act(async () => {
        await send('/api/rules/edits', 'POST', { year, change, ...(source && { source }) })
        // Leave first, so the refresh does not look for a rule that is gone.
        if (to) await navigateTo(to)
      }, done)
    }
    catch (error) { problem.value = problemOf(error) }
    finally { doing.value = null }
  }
  return { propose, problem, doing, saving, act }
}
