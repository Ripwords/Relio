import type { listFinds } from '~~/server/services/mailboxes'

export type EmailLists = Awaited<ReturnType<typeof listFinds>>

/** Emails for the chosen person to decide on, and those set aside lately. */
export async function useEmails(person: Ref<{ id: string } | null>) {
  const request = useRequestFetch()
  return useAsyncData('emails', async () => person.value ? request<EmailLists>('/api/emails', { query: { person: person.value.id } }) : { waiting: [], aside: [] }, { watch: [() => person.value?.id] })
}
