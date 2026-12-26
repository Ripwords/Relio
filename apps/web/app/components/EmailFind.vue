<script setup lang="ts">
import type { KeepResult, listFinds } from '~~/server/services/mailboxes'
import type { MailWhat } from '~~/shared/mail'

const { find } = defineProps<{ find: Awaited<ReturnType<typeof listFinds>>[number] }>()
const { act, busy } = useAct()
const confirm = useConfirm()
const toast = useToast()

const WHAT: Record<MailWhat, string> = { pay: 'Payslip or pay record', insurance: 'Insurance', donation: 'Donation', receipt: 'Receipt', tax: 'Tax or contributions' }
const why = computed(() => [find.relief ? `May fit ${find.relief}` : WHAT[find.what], find.totalSen === null ? null : rm(find.totalSen)].filter(Boolean).join(', '))

async function keep(): Promise<void> {
  let kept: KeepResult | undefined
  if (!await act(async () => { kept = await send<KeepResult>(`/api/emails/${find.id}/keep`, 'POST') }) || !kept) return
  const [document] = kept.documentIds
  toast.add({
    title: 'Kept in Records', color: 'success', icon: 'i-lucide-check',
    description: kept.claims ? `${plural(kept.claims, 'claim')} to confirm on Home.` : kept.unread ? 'The AI service could not read it. Fill in the details yourself.' : undefined,
    actions: [{ label: 'Open', size: 'md', color: 'neutral', variant: 'outline', onClick: () => { navigateTo({ path: '/records', query: { document } }) } }],
  })
}
async function skip(): Promise<void> {
  if (await confirm(`Skip ${find.sender}?`, 'Every email from this sender leaves this list, and new ones are not shown. You can undo this in Settings.', 'Skip sender'))
    await act(() => send(`/api/emails/${find.id}/dismiss`, 'POST', { skipSender: true }), 'Sender skipped')
}
</script>

<template>
  <li class="space-y-3 py-4">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <p class="font-medium text-highlighted wrap-anywhere">{{ find.subject || 'No subject' }}</p>
        <p class="text-sm text-muted wrap-anywhere">{{ find.sender }}, {{ day(find.sentOn) }}</p>
        <p class="mt-1 text-sm">{{ why }}</p>
        <p v-if="find.locked" class="mt-1 text-sm text-muted">The attached file needs a password, so its details cannot be read for you.</p>
      </div>
      <UDropdownMenu :items="[{ label: 'Skip this sender', icon: 'i-lucide-ban', onSelect: skip }]" size="lg">
        <UButton icon="i-lucide-ellipsis" color="neutral" variant="ghost" aria-label="More" class="shrink-0" />
      </UDropdownMenu>
    </div>
    <div class="flex flex-wrap gap-2">
      <UButton label="Keep" :loading="busy" @click="keep" />
      <UButton label="Not for tax" color="neutral" variant="outline" :disabled="busy" @click="act(() => send(`/api/emails/${find.id}/dismiss`, 'POST', { skipSender: false }))" />
    </div>
  </li>
</template>
