<script setup lang="ts">
const { find, aside, personId } = defineProps<{ find: EmailItem, aside: boolean, personId: string }>()
const emit = defineEmits<{ close: [] }>()
const { decide, undo, act, busy } = useEmailDecisions()
const confirm = useConfirm()
const toast = useToast()

const { data: mail, error, status, refresh } = useLazyAsyncData(`email-${find.id}`, () => $fetch<EmailView>(`/api/emails/${find.id}`), { server: false })
const facts = computed(() => [
  { label: 'From', value: find.senderName ? `${find.senderName}, ${find.sender}` : find.sender },
  { label: 'Sent', value: day(find.sentOn) },
  ...(find.totalSen === null ? [] : [{ label: 'Amount', value: rm(find.totalSen) }]),
  ...(find.relief ? [{ label: 'May fit', value: find.relief }] : []),
])
/** A password often fits other files from the same sender, so nobody has to type it again for those. */
async function unlocked(files: EmailFiles): Promise<void> {
  if (mail.value) mail.value = { ...mail.value, files }
  await refreshNuxtData('emails')
  // The file asked for is open. Whether others fit is a bonus, so trouble here is not worth a message.
  const { opened } = await send<{ opened: number }>('/api/emails/unlock', 'POST', { person: personId }).catch(() => ({ opened: 0 }))
  if (!opened) return
  await refreshNuxtData('emails')
  toast.add({ title: `The same password opened ${plural(opened, 'other email')}`, color: 'success', icon: 'i-lucide-lock-open' })
}
async function finish(run: Promise<unknown>): Promise<void> {
  await run
  emit('close')
}
async function skip(): Promise<void> {
  if (!await confirm(`Skip ${find.sender}?`, 'Every email from this sender is set aside, and new ones are not shown. Bringing one back undoes this.', 'Skip sender')) return
  if (await act(() => send('/api/emails/dismiss', 'POST', { ids: [find.id], skipSender: true }), 'Sender skipped')) emit('close')
}
</script>

<template>
  <div class="space-y-5">
    <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      <template v-for="fact in facts" :key="fact.label"><dt class="text-muted">{{ fact.label }}</dt><dd class="min-w-0 text-highlighted wrap-anywhere">{{ fact.value }}</dd></template>
    </dl>
    <div v-if="aside" class="flex"><UButton label="Bring back" icon="i-lucide-undo-2" :loading="busy" @click="finish(undo([find.id]))" /></div>
    <div v-else class="flex flex-wrap gap-2">
      <UButton label="Keep this one" :loading="busy" @click="finish(decide([find.id], []))" />
      <UButton label="Set aside" color="neutral" variant="outline" :disabled="busy" @click="finish(decide([], [find.id]))" />
    </div>
    <USeparator />
    <div v-if="error" class="space-y-3">
      <p class="text-muted">{{ problemOf(error) }}</p>
      <UButton label="Try again" color="neutral" variant="outline" @click="refresh()" />
    </div>
    <div v-else-if="status !== 'success' || !mail" class="space-y-3" role="status" aria-label="Opening the email"><USkeleton class="h-9 w-full" /><USkeleton class="h-4 w-3/4" /><USkeleton class="h-4 w-1/2" /></div>
    <template v-else>
      <div v-if="mail.files.length" class="space-y-2">
        <p v-if="mail.files.some(f => f.locked)" class="text-sm text-muted">You can keep a locked file without its password, but Relio cannot read it.</p>
        <EmailFile v-for="(file, i) in mail.files" :key="i" :file="file" :address="`/api/emails/${find.id}/files/${i}`" @unlocked="unlocked" />
      </div>
      <p v-if="mail.text.trim()" class="text-sm whitespace-pre-line wrap-anywhere">{{ mail.text.trim() }}</p>
      <p v-else-if="!mail.files.length" class="text-sm text-muted">This email has no text.</p>
    </template>
    <template v-if="!aside">
      <USeparator />
      <UButton label="Skip this sender" icon="i-lucide-ban" color="neutral" variant="ghost" class="-ml-2" :disabled="busy" @click="skip" />
    </template>
  </div>
</template>
