/** Whose records are open, and for which year. */
export async function useScope() {
  const chosen = useCookie<string | null>('person', { sameSite: 'lax', maxAge: 60 * 60 * 24 * 365, default: () => null })
  const years = useState<Record<string, number>>('years', () => ({}))
  const { data: household } = await useFetch('/api/household', { key: 'household' })

  const people = computed(() => household.value?.taxpayers ?? [])
  const person = computed(() => people.value.find(p => p.id === chosen.value) ?? people.value[0] ?? null)
  const year = computed({
    get: () => person.value ? years.value[person.value.id] ?? person.value.openYear : 0,
    set: (value: number) => { if (person.value) years.value = { ...years.value, [person.value.id]: value } },
  })
  const today = computed(() => household.value?.today ?? '')
  const choosePerson = (id: string): void => { chosen.value = id }
  return { household, people, person, year, today, choosePerson }
}
export type Scope = Awaited<ReturnType<typeof useScope>>
