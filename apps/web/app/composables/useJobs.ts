import { isActive, type JobDetail, type JobKind, type JobView } from '~~/shared/jobs'

/** A long task that ended without doing what was asked. */
export class JobProblem extends Error {
  constructor(readonly kind: string, message: string) { super(message) }
}

const EVERY_MS = 1500

/**
 * The long tasks the server is going on with, for every page. A task is started by a request that answers at once.
 * From then on it is the server's: it goes on when the page is left, closed or reloaded, and this only watches it.
 */
export function useJobs() {
  const jobs = useState<JobView[]>('jobs', () => [])
  const fetcher = useRequestFetch()

  function set(next: JobView[]): void {
    const before = jobs.value
    jobs.value = next
    // What a task made is on the pages now: they are loaded again once, when it ends.
    const ended = before.some(was => isActive(was) && !next.some(now => now.id === was.id && isActive(now)))
    if (ended && import.meta.client) void refreshNuxtData()
  }
  /** Asks the server what is running. What is known stays when it cannot be reached, as during a restart. */
  async function load(): Promise<JobView[]> {
    try { set(await fetcher<JobView[]>('/api/jobs')) }
    catch { /* The next look says. */ }
    return jobs.value
  }
  const put = (job: JobView): JobView => {
    set([...jobs.value.filter(j => j.id !== job.id), job])
    return job
  }
  const drop = (id: string): void => { jobs.value = jobs.value.filter(j => j.id !== id) }

  /** Starts a task and has it watched. The answer is the task, not what it will make. */
  const start = async (url: string, body?: Record<string, unknown> | FormData): Promise<JobView> => put(await send<JobView>(url, 'POST', body))
  const cancel = async (id: string): Promise<void> => { put(await send<JobView>(`/api/jobs/${id}/cancel`, 'POST')) }
  const retry = async (id: string): Promise<void> => { put(await send<JobView>(`/api/jobs/${id}/retry`, 'POST')) }
  async function seen(id: string): Promise<void> {
    drop(id)
    await send(`/api/jobs/${id}/seen`, 'POST').catch(() => {})
  }
  async function undo(id: string): Promise<void> {
    await send(`/api/jobs/${id}/undo`, 'POST')
    drop(id)
    await refreshNuxtData()
  }

  /** Waits for a task to end, however it ends. */
  function ended<Out>(id: string): Promise<JobDetail<Out>> {
    return new Promise((resolve, reject) => {
      let over = false
      const stop = watch(jobs, (all) => {
        const job = all.find(j => j.id === id)
        if (over || (job && isActive(job))) return
        over = true
        queueMicrotask(() => stop())
        $fetch<JobDetail<Out>>(`/api/jobs/${id}`).then(resolve, reject)
      }, { immediate: true })
    })
  }

  let here = true
  if (getCurrentScope()) onScopeDispose(() => { here = false })
  /**
   * Starts a task and waits for what it makes, for a page that shows it. A task that failed throws what went wrong.
   * When the page is gone by then, the activity line says how it went instead.
   */
  async function run<Out>(url: string, body?: Record<string, unknown> | FormData): Promise<Out> {
    const { id } = await start(url, body)
    const job = await ended<Out>(id)
    if (here) void seen(id)
    if (job.state === 'failed' || job.out === null) throw new JobProblem(job.error?.class ?? job.state, job.error?.message ?? 'It was stopped before it finished.')
    return job.out
  }

  /** The task of this kind that is running now, for the button that started it. */
  const active = (kind: JobKind | JobKind[], which: (job: JobView) => boolean = () => true) =>
    computed(() => jobs.value.find(j => isActive(j) && [kind].flat().includes(j.kind) && which(j)))

  /** Watches a task whose outcome this page shows itself: when it ends with the page still open, the activity line does not say it again. */
  function quiet(job: JobView): void {
    put(job)
    void ended(job.id).then(() => { if (here) void seen(job.id) }, () => {})
  }

  return { jobs, load, track: put, quiet, start, cancel, retry, seen, undo, ended, run, active }
}

/**
 * Keeps the list of tasks current, for the whole app. Asks every second or two while something runs and not at all otherwise,
 * and once whenever the page is opened, comes back into view, or another page is gone to, which is how a second tab finds out.
 */
export function useJobsWatch(signedIn: () => boolean): void {
  const { jobs, load } = useJobs()
  const route = useRoute()
  useAsyncData('jobs', () => signedIn() ? load() : Promise.resolve([]))
  if (import.meta.server) return

  let timer: ReturnType<typeof setTimeout> | undefined
  const busy = computed(() => jobs.value.some(isActive))
  function tick(): void {
    timer = setTimeout(async () => {
      await load()
      timer = undefined
      if (busy.value) tick()
    }, EVERY_MS)
  }
  watch(busy, (on) => { if (on && !timer) tick() }, { immediate: true })
  const look = (): void => { if (signedIn() && document.visibilityState === 'visible') void load() }
  watch(() => route.fullPath, look)
  onMounted(() => {
    document.addEventListener('visibilitychange', look)
    window.addEventListener('focus', look)
  })
  onUnmounted(() => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', look)
    window.removeEventListener('focus', look)
  })
}
