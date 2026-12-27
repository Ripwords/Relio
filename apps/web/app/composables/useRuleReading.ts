import { FetchError } from 'ofetch'
import type { DraftOut } from '~~/server/services/job-kinds'

/** Asks the AI to read a text for rule changes. It can take minutes, and the server goes on with it whatever page is open. */
export function useRuleReading() {
  const router = useRouter()
  const { start, ended, seen, active } = useJobs()
  const job = active('rule-draft')
  /** What is being read now, or null. */
  const reading = computed(() => job.value?.about.kind === 'rule-draft' ? job.value.about.title : null)

  /** Null when it worked or the person has gone elsewhere, where the activity line says how it went. Otherwise what went wrong. */
  async function read(body: Record<string, unknown> | FormData, query = ''): Promise<string | null> {
    if (reading.value !== null) return null
    const from = router.currentRoute.value.path
    try {
      const { id } = await start(`/api/rules/drafts${query}`, body)
      const done = await ended<DraftOut>(id)
      if (router.currentRoute.value.path !== from) return null
      void seen(id)
      if (!done.out) return done.error?.message ?? 'Something went wrong. Try again.'
      await router.push(`/rules/drafts/${done.out.draftId}`)
      return null
    }
    catch (error) {
      if (error instanceof FetchError && error.statusCode === 401) {
        await router.push('/login')
        return null
      }
      return problemOf(error)
    }
  }
  return { reading, read }
}
