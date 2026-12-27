<script setup lang="ts">
import type { SourceInYear } from '~~/server/services/income'
import type { Accepted, Choice } from '~~/server/services/transfers'
import { isRead, WHAT_LABEL, type TransferItem } from '~~/shared/transfers'

const { transfer, personId, sources } = defineProps<{ transfer: TransferItem, personId: string, sources: readonly Pick<SourceInYear, 'id' | 'kind' | 'name'>[] }>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()
const toast = useToast()
const choice = ref<Choice | null>(null)
const start = transfer.what ? { what: transfer.what, sourceId: transfer.sourceId, sourceName: null, isRegular: null } : null
const now = computed(() => transfer.what ? answerWords({ what: transfer.what, sourceId: transfer.sourceId, sourceName: null }, sources) : null)
const same = computed(() => !!choice.value && choice.value.what === transfer.what && (choice.value.sourceId ?? null) === transfer.sourceId)
const ids = [transfer.documentId]

async function save(): Promise<void> {
  const said = choice.value
  if (!said) return
  let result: Accepted | undefined
  if (!await act(async () => { result = await send<Accepted>('/api/transfers/accept', 'POST', { personId, documentIds: ids, choice: said }) }) || !result) return
  const { title, description } = acceptedWords(result, [transfer], sources, said.name ?? null)
  const [made, id] = [result.made, `transfer-${transfer.documentId}-${Date.now()}`]
  toast.add({ id, title, description, color: result.accepted.length ? 'success' : 'warning', icon: result.accepted.length ? 'i-lucide-check' : 'i-lucide-circle-alert', duration: 10_000, actions: result.accepted.length
    ? [{ label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const, onClick: () => { toast.remove(id); void act(() => send('/api/transfers/undo', 'POST', { personId, documentIds: ids, made }), 'Waiting again') } }]
    : [] })
  emit('done')
}
async function askAgain(): Promise<void> {
  if (await act(() => send('/api/transfers/undo', 'POST', { personId, documentIds: ids }), 'Waiting again, and counted for nothing')) emit('done')
}
</script>

<template>
  <div class="space-y-4">
    <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      <dt class="text-muted">Credited</dt><dd class="text-default">{{ transferDay(transfer) }}</dd>
      <template v-if="transfer.reference"><dt class="text-muted">Reference</dt><dd class="wrap-anywhere text-default">{{ transfer.reference }}</dd></template>
      <template v-if="transfer.accountLast4"><dt class="text-muted">To account</dt><dd class="text-default">•••• {{ transfer.accountLast4 }}</dd></template>
      <template v-if="now"><dt class="text-muted">Now</dt><dd class="text-default">{{ now }}</dd></template>
    </dl>
    <UButton :to="{ path: '/records', query: { document: transfer.documentId } }" label="Open the document" icon="i-lucide-file-text" color="neutral" variant="outline" />
    <p v-if="!isRead(transfer)" class="rounded-lg bg-elevated p-3 text-sm text-default">Its amount or date could not be read, so it cannot be counted as income yet. Open the document and type them in.</p>
    <TransferChoice v-model="choice" :payer="transfer.payer" :sources="sources" :start="start" one />
    <p class="text-sm text-muted">This changes only this transfer. What you said about the payer stays for the rest.</p>
    <div class="flex flex-wrap gap-2">
      <UButton :label="transfer.what ? 'Change this transfer' : choice ? `Save as ${WHAT_LABEL[choice.what].toLowerCase()}` : 'Save'" :loading="busy" :disabled="!choice || same" @click="save" />
      <UButton v-if="transfer.what" label="Ask me again" color="neutral" variant="outline" :loading="busy" @click="askAgain" />
    </div>
  </div>
</template>
