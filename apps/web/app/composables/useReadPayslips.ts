import { FetchError } from 'ofetch'
import type { DocumentItem } from '~~/server/services/documents'
import type { ReadResult } from '~~/server/services/reading'

/**
 * Reads every payslip that has no figures yet, one after another, because the person pressed for it.
 * Each file goes to the AI service by the same route as "Read the details for me". One that fails does not stop the rest.
 */
export function useReadPayslips(documents: Ref<DocumentItem[] | null | undefined>) {
  const toast = useToast()
  /** Locked, or read without finding figures: asking again would only repeat it. Opening the document is the way on. */
  const settled = ref(new Set<string>())
  const waiting = computed(() => payslipsToRead(documents.value ?? [], settled.value))
  const progress = ref<{ at: number, of: number }>()
  const stopping = ref(false)

  async function readAll(): Promise<void> {
    if (progress.value) return
    const ids = waiting.value
    const years = new Map((documents.value ?? []).map(d => [d.id, d.year]))
    let counts = noneRead()
    let failures = 0
    let problem: string | undefined
    stopping.value = false
    for (const [i, id] of ids.entries()) {
      if (stopping.value || failures >= GIVE_UP_AFTER) {
        counts = { ...counts, left: ids.length - i }
        break
      }
      progress.value = { at: i + 1, of: ids.length }
      try {
        const result = await send<ReadResult>(`/api/documents/${id}/read`, 'POST')
        const outcome = outcomeOf(result)
        counts = tally(counts, outcome, result.year !== years.get(id))
        if (outcome === 'empty') settled.value = new Set([...settled.value, id])
        failures = 0
      }
      catch (error) {
        const status = error instanceof FetchError ? error.statusCode : undefined
        if (status === 401) {
          progress.value = undefined
          await navigateTo('/login')
          return
        }
        const outcome = failureOf(status)
        counts = tally(counts, outcome, false)
        if (outcome === 'locked') settled.value = new Set([...settled.value, id])
        // A locked file says nothing about the service, so it neither counts towards giving up nor clears it.
        else {
          failures++
          problem = problemOf(error)
        }
      }
    }
    await refreshNuxtData()
    progress.value = undefined
    stopping.value = false
    const gaveUp = failures >= GIVE_UP_AFTER && counts.left > 0
    toast.add({
      title: counts.left ? 'Reading stopped' : 'Reading finished',
      description: [readSummary(counts), ...(gaveUp && problem ? [problem] : [])].join(' '),
      color: gaveUp ? 'error' : counts.read ? 'success' : 'warning', icon: gaveUp || !counts.read ? 'i-lucide-circle-alert' : 'i-lucide-check', duration: 15_000,
    })
  }

  return { waiting, progress, stopping, readAll, stop: () => { stopping.value = true } }
}
