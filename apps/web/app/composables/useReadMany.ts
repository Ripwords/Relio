/**
 * Reads several documents one after another, because the person pressed for it: the payslips that have no figures yet,
 * or the documents nobody has sorted. The server reads them, so it goes on when this page is left, and the activity line
 * says how it went. One that fails does not stop the rest.
 * @param ids What one press would read now.
 */
export function useReadMany(what: ReadJob, person: () => string | undefined, ids: () => string[]) {
  const { act } = useAct()
  const { start, cancel, active } = useJobs()
  const job = active('read-documents', j => j.about.kind === 'read-documents' && j.about.what === what && j.personId === person())
  const waiting = computed(() => ids())
  const progress = computed(() => job.value ? { at: Math.min(job.value.done + 1, job.value.total), of: job.value.total } : undefined)
  const stopping = computed(() => job.value?.stopping ?? false)

  async function readAll(): Promise<void> {
    const personId = person()
    if (job.value || !personId || !waiting.value.length) return
    await act(() => start('/api/documents/read', { person: personId, what, ids: waiting.value }))
  }
  /** The one being read finishes, and no other is sent. */
  async function stop(): Promise<void> {
    const id = job.value?.id
    if (id) await act(() => cancel(id))
  }

  return { waiting, progress, stopping, readAll, stop }
}
