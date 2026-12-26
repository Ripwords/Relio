import { FetchError } from 'ofetch'

/** Asks the AI to read a text for rule changes. It can take minutes, so it carries on while other pages are open. */
export function useRuleReading() {
  const reading = useState<string | null>('rule-reading', () => null)
  const router = useRouter()
  const toast = useToast()

  /** Null when it worked, or what went wrong. */
  async function read(title: string, body: Record<string, unknown> | FormData, query = ''): Promise<string | null> {
    if (reading.value !== null) return null
    const from = router.currentRoute.value.path
    const stayed = (): boolean => router.currentRoute.value.path === from
    reading.value = title
    try {
      const { id } = await send<{ id: string }>(`/api/rules/drafts${query}`, 'POST', body)
      const to = `/rules/drafts/${id}`
      if (stayed()) await router.push(to)
      else {
        toast.add({ title: `Relio has read ${title}`, icon: 'i-lucide-check', color: 'success', duration: 10_000, actions: [{ label: 'See what it found', size: 'md', color: 'neutral', variant: 'outline', to }] })
        await refreshNuxtData()
      }
      return null
    }
    catch (error) {
      if (error instanceof FetchError && error.statusCode === 401) {
        await router.push('/login')
        return null
      }
      const problem = problemOf(error)
      if (!stayed()) toast.add({ title: `${title}: ${problem}`, icon: 'i-lucide-circle-alert', color: 'error', duration: 10_000 })
      return problem
    }
    finally { reading.value = null }
  }
  return { reading: readonly(reading), read }
}
