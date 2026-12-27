<script setup lang="ts">
import { canConfirm } from '~~/shared/claimants'
import type { DocumentItem } from '~~/server/services/documents'
import type { JudgedClaim, YearView } from '~~/server/services/year'

/** A claim that counts, or would but for a reason it gives. What is only suggested is listed by SuggestedClaims, to tick and confirm. */
const { claim, view, openDocument, summary, counts = null, why = null } = defineProps<{
  claim: JudgedClaim, view: YearView
  /** A confirmed claim on its receipt: whether it counts and under what. The amount follows it. */
  summary?: string
  /** With a summary: whether it counts, and the one reason to know when it does not, or does in name only. */
  counts?: boolean | null
  why?: string | null
  /** The document this line is shown in, when it is. */
  openDocument?: string
}>()
const { act, busy } = useAct()
const confirm = useConfirm()
const editing = ref(false)
const needs = computed(() => result.value !== 'ineligible' && result.value !== 'notInThisYear' && !claim.documentIds.length ? claim.expects.map(k => documentLabels[k].toLowerCase()).join(' and ') : '')
/** Nobody it could be for: the notice below says what to check. */
const blocked = computed(() => !canConfirm(claim, view.off))
const result = computed(() => view.confirmed.claims.find(c => c.id === claim.id)?.status)
const note = computed(() => {
  const who = claim.childId ? view.children.find(c => c.id === claim.childId)?.name ?? claimantLabels.child : claim.claimant && claim.claimant !== 'self' ? claimantLabels[claim.claimant] : null
  return [...claim.vendors, who, claim.note].filter(Boolean).join(', ')
})
/** The proof it still needs can be added now, or be one already in Records. Those are looked up only once the claim is opened. */
const inRecords = ref<DocumentItem[]>([])
const documentId = ref<string>()
watch(editing, async (open) => {
  if (!open || !needs.value) return
  inRecords.value = await $fetch<DocumentItem[]>('/api/documents', { query: { person: view.person.id, year: view.year } }).catch(() => [])
})
const receipts = computed(() => receiptsFor(claim.id, inRecords.value).map(d => ({ label: copyLine(d).name, value: d.id })))
const addLabel = computed(() => claim.expects.length === 1 && claim.expects[0] === 'officialReceipt' ? 'Add the receipt' : 'Add the document')
async function attach(): Promise<void> {
  if (documentId.value && await act(() => send(`/api/documents/${documentId.value}/link`, 'POST', { claimId: claim.id }), 'Attached')) editing.value = false
}
async function remove(): Promise<void> {
  if (await confirm('Remove this claim?', 'Its documents stay in Records.', 'Remove') && await act(() => send(`/api/claims/${claim.id}`, 'DELETE'), 'Removed')) editing.value = false
}
</script>

<template>
  <div class="flex items-center gap-3" :class="{ 'py-2': !summary, 'flex-wrap': blocked }">
    <button v-if="summary" type="button" class="group -mx-2 flex min-h-11 min-w-0 grow items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary" @click="editing = true">
      <UIcon v-if="counts !== null" :name="counts ? 'i-lucide-circle-check' : 'i-lucide-circle-alert'" class="size-5 shrink-0 self-start mt-0.5" :class="counts ? 'text-success' : 'text-warning'" />
      <span class="min-w-0 grow">
        <span class="block font-medium text-highlighted [overflow-wrap:anywhere] group-hover:text-primary">{{ summary }} <span class="whitespace-nowrap">· {{ rm(claim.amountSen) }}</span></span>
        <span v-if="why && !blocked" class="block text-sm text-muted [overflow-wrap:anywhere]">{{ why }}</span>
      </span>
      <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-muted" />
    </button>
    <button v-else type="button" class="min-h-11 min-w-0 grow text-left [overflow-wrap:anywhere]" @click="editing = true">
      <span class="block text-highlighted">{{ claim.name }}</span>
      <span v-if="note" class="block text-sm text-muted">{{ note }}</span>
      <span v-if="view.off.includes(claim.code)" class="block text-sm text-muted">Not counted. You switched this relief off.</span>
      <span v-else-if="claim.claimantProblem && !blocked" class="block text-sm text-warning">Not counted. {{ claim.claimantProblem }}</span>
      <span v-else-if="claim.unmet && !blocked" class="block text-sm text-warning">Not counted. It counts only if {{ claim.unmet }}.</span>
      <span v-else-if="result === 'notInThisYear'" class="block text-sm text-warning">Not counted. This relief does not exist in {{ view.year }}.</span>
      <span v-else-if="result === 'needsInfo'" class="block text-sm text-muted">Not counted until a question is answered.</span>
      <span v-if="needs" class="block text-sm text-muted">Still needs: {{ needs }}. <span class="font-medium text-primary">Add it</span></span>
    </button>
    <span v-if="!summary" class="shrink-0 tabular-nums">{{ rm(claim.amountSen) }}</span>
    <ClaimantNotice v-if="blocked && claim.claimantProblem" class="basis-full" :problem="claim.claimantProblem" :year="view.year" />
    <UModal v-model:open="editing" title="Change this claim" :description="claim.name">
      <template #body>
        <section v-if="needs" class="mb-5 space-y-3 rounded-lg bg-elevated p-3" aria-label="What this claim still needs">
          <p class="text-sm text-default">Still needs: {{ needs }}.</p>
          <UButton :to="{ path: '/add', query: { claim: claim.id } }" :label="addLabel" icon="i-lucide-camera" block />
          <div v-if="receipts.length" class="flex items-end gap-2">
            <UFormField label="Or use one already in Records" class="min-w-0 grow">
              <USelectMenu v-model="documentId" :items="receipts" value-key="value" class="w-full" placeholder="Choose" :search-input="receipts.length > 8 ? { placeholder: 'Search' } : false" />
            </UFormField>
            <UButton label="Attach" color="neutral" variant="outline" :disabled="!documentId" :loading="busy" @click="attach" />
          </div>
        </section>
        <ClaimForm :view="view" :claim="claim" :quiet="!!needs" :open-document="openDocument" @done="editing = false" />
        <UButton label="Remove claim" color="error" variant="ghost" block class="mt-3" @click="remove" />
      </template>
    </UModal>
  </div>
</template>
