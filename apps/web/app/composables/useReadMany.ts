import { FetchError } from 'ofetch'
import type { ReadResult } from '~~/server/services/reading'

/**
 * Reads several documents one after another, because the person pressed for it: the payslips that have no figures yet,
 * or the documents nobody has sorted. Each file goes to the AI service by the same route as "Read the details for me".
 * One that fails does not stop the rest. Leaving the page stops it, as Stop does.
 * @param ids What one press would read now, less what is settled.
 * @param yearOf The year a document is filed under, to tell when reading moved it.
 */
export function useReadMany(job: ReadJob, ids: (settled: ReadonlySet<string>) => string[], yearOf: (id: string) => number | undefined) {
  const toast = useToast()
  /** Locked, or read without finding figures: asking again would only repeat it. Opening the document is the way on. */
  const settled = ref(new Set<string>())
  const waiting = computed(() => ids(settled.value))
  const progress = ref<{ at: number, of: number }>()
  const stopping = ref(false)
  /** The page this was started from is gone, and with it the progress and the Stop button. The one being read finishes, and no other is sent. */
  let left = false
  onScopeDispose(() => { left = true })

  async function readAll(): Promise<void> {
    if (progress.value) return
    const sending = waiting.value
    const years = new Map(sending.map(id => [id, yearOf(id)]))
    let counts = noneRead()
    let failures = 0
    let problem: string | undefined
    stopping.value = false
    for (const [i, id] of sending.entries()) {
      if (!sendsNext({ stopped: stopping.value, left, failures })) {
        counts = { ...counts, left: sending.length - i }
        break
      }
      progress.value = { at: i + 1, of: sending.length }
      try {
        const result = await send<ReadResult>(`/api/documents/${id}/read`, 'POST')
        // A payslip counts once its figures are kept. Anything else counts once it is read, since reading is what sorts it.
        const outcome = job === 'payslips' ? outcomeOf(result) : 'read'
        counts = tally(counts, outcome, result.year !== years.get(id), job === 'documents' ? sortedAs(result) : undefined)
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
      description: [readSummary(counts, job), ...(gaveUp && problem ? [problem] : [])].join(' '),
      color: gaveUp ? 'error' : counts.read ? 'success' : 'warning', icon: gaveUp || !counts.read ? 'i-lucide-circle-alert' : 'i-lucide-check', duration: 15_000,
    })
  }

  return { waiting, progress, stopping, readAll, stop: () => { stopping.value = true } }
}
