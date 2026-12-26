import type { listFinds } from '~~/server/services/mailboxes'

/** Emails waiting for the chosen person to keep or dismiss. */
export async function useEmails(person: Ref<{ id: string } | null>) {
  const request = useRequestFetch()
  return useAsyncData('emails', async () => person.value ? request<Awaited<ReturnType<typeof listFinds>>>('/api/emails', { query: { person: person.value.id } }) : [], { watch: [() => person.value?.id] })
}
