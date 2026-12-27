import { FetchError } from 'ofetch'

export function problemOf(error: unknown): string {
  if (error instanceof JobProblem) return error.message
  if (error instanceof FetchError) {
    const data: unknown = error.data
    const message = typeof data === 'object' && data !== null && 'statusMessage' in data ? data.statusMessage : null
    if (typeof message === 'string' && message && error.statusCode !== 500) return message
    if (error.statusCode === undefined) return 'The server could not be reached. Try again.'
  }
  return 'Something went wrong. Try again.'
}

/** True when the server answered with a problem, or could not be reached. */
export const isFetchProblem = (error: unknown): boolean => error instanceof FetchError

/** A plain string keeps TypeScript from expanding every route for a built-up address. */
export const send = <T = unknown>(url: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: Record<string, unknown> | FormData): Promise<T> =>
  $fetch<T>(url, { method, body })

/** Runs a change, reloads what is on screen, and says what went wrong if it fails. */
export function useAct() {
  const toast = useToast()
  const busy = ref(false)
  /** `say` may give its own words for a failure, or null to stay silent. Left out, the server's words are used. */
  async function act(run: () => Promise<unknown>, done?: string, say?: (error: unknown) => string | null | undefined): Promise<boolean> {
    if (busy.value) return false
    busy.value = true
    try {
      await run()
      await refreshNuxtData()
      if (done) toast.add({ title: done, color: 'success', icon: 'i-lucide-check', duration: 2500 })
      return true
    }
    catch (error) {
      if (error instanceof FetchError && error.statusCode === 401) {
        await navigateTo('/login')
        return false
      }
      const said = say?.(error)
      if (said !== null) toast.add({ title: said ?? problemOf(error), color: 'error', icon: 'i-lucide-circle-alert' })
      return false
    }
    finally { busy.value = false }
  }
  return { act, busy }
}
