import type { YearView } from '~~/server/services/year'

/** The December list for Home, until it is hidden for that year. */
export function useYearEnd(view: Ref<YearView | null | undefined>, today: Ref<string>) {
  const hiddenFor = useCookie<number | null>('yearEndHidden', { sameSite: 'lax', maxAge: 60 * 60 * 24 * 60, default: () => null })
  const found = computed(() => view.value && hiddenFor.value !== view.value.year ? yearEnd(view.value, today.value) : null)
  const hide = (): void => { hiddenFor.value = view.value?.year ?? null }
  return { found, hide }
}
