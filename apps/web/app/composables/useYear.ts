import type { YearView } from '~~/server/services/year'

/** The open year, worked out in full. Null until there is someone to work it out for. */
export async function useYear({ person, year }: Pick<Scope, 'person' | 'year'>) {
  const request = useRequestFetch()
  const url = computed(() => person.value ? `/api/year?person=${person.value.id}&year=${year.value}` : null)
  const { data, error } = await useAsyncData('year', async () => url.value ? request<YearView>(url.value) : null, { watch: [url] })
  return { view: data, error }
}
