const NEAR = 80

/** Keeps the newest message in view, unless the person has scrolled up to read. */
export function useFollowEnd(grows: () => unknown) {
  const atEnd = ref(true)
  const page = (): HTMLElement => document.documentElement
  const measure = (): void => { atEnd.value = page().scrollHeight - window.innerHeight - window.scrollY < NEAR }
  function toEnd(): void {
    atEnd.value = true
    window.scrollTo({ top: page().scrollHeight, behavior: 'instant' })
  }
  const follow = (): void => { if (atEnd.value) toEnd() }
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
  return { atEnd, toEnd }
}
