const EVERY_MS = 5 * 60_000
const AT_MOST_EVERY_MS = 30_000

/**
 * A page left open keeps running the build it loaded, however many newer ones the server has had since: nothing asks it to load
 * them, so what was fixed stays broken in that tab. This asks the server for its build when the page is looked at again and every
 * few minutes, says once that there is a new one, and loads it at the next move to another page.
 */
export default defineNuxtPlugin((nuxtApp) => {
  if (import.meta.dev) return
  const updated = useNewVersion()
  const { buildId, buildAssetsDir, baseURL } = useRuntimeConfig().app
  const latest = `${baseURL.replace(/\/$/, '')}${buildAssetsDir}builds/latest.json`
  let asked = 0
  async function check(): Promise<void> {
    if (updated.value || Date.now() - asked < AT_MOST_EVERY_MS) return
    asked = Date.now()
    try {
      const response = await fetch(`${latest}?${asked}`, { cache: 'no-store' })
      if (!response.ok) return
      const build: unknown = await response.json()
      if (typeof build === 'object' && build !== null && 'id' in build && build.id !== buildId) updated.value = true
    }
    // Offline, or the server is restarting: the next look asks again.
    catch {}
  }
  nuxtApp.hook('app:manifest:update', () => { updated.value = true })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void check() })
  window.addEventListener('focus', () => { void check() })
  window.addEventListener('online', () => { void check() })
  setInterval(() => { void check() }, EVERY_MS)
  // Moving to another page is the moment nothing typed is lost by loading it afresh.
  useRouter().beforeEach(async (to, from) => {
    if (to.path === from.path) return
    await check()
    if (!updated.value) return
    window.location.assign(to.fullPath)
    return false
  })
})
