import type { FigureProof } from '~~/server/services/proof'

export type ProofMap = Record<string, FigureProof>

/** The documents behind each payment, cost and claim of the open year, by the figure's ID. Rows read it with `proofOf`. */
export async function useProof({ person, year }: Pick<Scope, 'person' | 'year'>) {
  const request = useRequestFetch()
  const url = computed(() => person.value ? `/api/proof?person=${person.value.id}&year=${year.value}` : null)
  const { data } = await useAsyncData('proof', async () => url.value ? request<ProofMap>(url.value).catch(() => ({})) : {}, { watch: [url] })
  return data
}

/** What the page loaded about one figure's documents. Null on a page that did not load any, so a row there shows nothing about them. */
export function proofOf(id: () => string) {
  const { data } = useNuxtData<ProofMap>('proof')
  return computed(() => data.value?.[id()] ?? null)
}
