const NEAR = 80

/**
 * Follows a reply as it grows, until its start reaches the top. A long one is then read from its beginning.
 * Stops when the person scrolls up, and never moves them back up.
 */
export function useFollowEnd(grows: () => unknown, exchange: () => Exchange | null) {
  const atEnd = ref(true)
  let following = true
  const page = (): HTMLElement => document.documentElement
  const end = (): number => page().scrollHeight - window.innerHeight
  function target(): number {
    const latest = exchange()
    return latest ? followTo(latest, window.scrollY, window.innerHeight, end()) : end()
  }
  function measure(): void {
    atEnd.value = end() - window.scrollY < NEAR
    following = target() - window.scrollY < NEAR
  }
  function toEnd(): void {
    following = true
    window.scrollTo({ top: end(), behavior: 'instant' })
    atEnd.value = true
  }
  function follow(): void {
    const top = target()
    if (following && top > window.scrollY) window.scrollTo({ top, behavior: 'instant' })
    atEnd.value = end() - window.scrollY < NEAR
  }
  /** For a chat that was just opened. */
  function restart(): void { following = true }
  watch(grows, follow, { flush: 'post' })
  onMounted(() => {
    follow()
    window.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', follow)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('scroll', measure)
    window.removeEventListener('resize', follow)
  })
  return { atEnd, toEnd, restart }
}
