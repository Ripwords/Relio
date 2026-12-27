<script setup lang="ts">
import { canConfirm } from '~~/shared/claimants'
import type { DocumentItem } from '~~/server/services/documents'
import type { JudgedClaim, YearView } from '~~/server/services/year'

/** A claim that counts, or would but for a reason it gives. What is only suggested is listed by SuggestedClaims, to tick and confirm. */
const { claim, view, openDocument, summary, counts = null, why = null, label, inRepeat = false } = defineProps<{
  claim: JudgedClaim, view: YearView
  /** In a list of one issuer's bills, where the issuer is said once above: what tells this bill from the others. */
  label?: string
  /** Among equal bills for one person, who is named once above too. */
  inRepeat?: boolean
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
const who = computed(() => claimWho(claim, view.children))
/** Inside a relief the issuer names the claim. One with no document goes by its note, or by its relief. */
const title = computed(() => label ?? (claim.vendors.join(', ') || claim.note || claim.name))
const detail = computed(() => [
  label ? null : claim.documentDate ? day(claim.documentDate) : claim.documentIds.length ? 'No date' : null,
  inRepeat ? null : who.value, claim.note === title.value ? null : claim.note,
].filter(Boolean).join(' · '))
const refused = computed(() => whyNotCounted(claim, view))
/** One press to the document: the copy to settle, the receipt, or the way to add one. */
const source = computed(() => {
  const id = claim.keptTwice ?? claim.documentIds[0]
  return id
    ? { to: { path: '/records', query: { document: id } }, icon: 'i-lucide-file-text', label: `Open the document of ${claim.name}, ${title.value}` }
    : { to: { path: '/add', query: { claim: claim.id } }, icon: 'i-lucide-camera', label: `Add a document for ${claim.name}, ${title.value}` }
})
/** The proof it still needs can be added now, or be one already in Records. Those are looked up only once the claim is opened. */
const proof = proofOf(() => claim.id)
const attaching = ref(false)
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
  <div :class="summary ? 'flex flex-wrap items-center gap-y-2' : 'suggestion-row'">
    <button v-if="summary" type="button" class="group -mx-2 flex min-h-11 min-w-0 grow items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary" @click="editing = true">
      <UIcon v-if="counts !== null" :name="counts ? 'i-lucide-circle-check' : 'i-lucide-circle-alert'" class="size-5 shrink-0 self-start mt-0.5" :class="counts ? 'text-success' : 'text-warning'" />
      <span class="min-w-0 grow">
        <span class="block font-medium text-highlighted [overflow-wrap:anywhere] group-hover:text-primary">{{ summary }} <span class="whitespace-nowrap">· {{ rm(claim.amountSen) }}</span></span>
        <span v-if="why && !blocked" class="block text-sm text-muted [overflow-wrap:anywhere]">{{ why }}</span>
      </span>
      <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-muted" />
    </button>
    <template v-else>
      <button type="button" class="suggestion-text group" :class="{ 'pl-4': label }" @click="editing = true">
        <span class="min-w-0 text-highlighted group-hover:text-primary">{{ title }}</span>
        <span class="money">{{ rm(claim.amountSen) }}</span>
        <span class="more text-sm text-muted">
          <span v-if="detail" class="block">{{ detail }}</span>
          <span v-if="refused && !(blocked && claim.claimantProblem)" class="block" :class="{ 'text-warning': refused !== NEEDS_ANSWER }">{{ refused }}</span>
          <span v-if="claim.keptTwice" class="block text-warning">Possible duplicate. Open its document to check.</span>
          <span v-if="needs" class="block">Still needs: {{ needs }}.</span>
        </span>
      </button>
      <UButton class="suggestion-source" :icon="source.icon" :to="source.to" :aria-label="source.label" color="neutral" variant="ghost" />
      <ProofHint v-if="proof" v-model:open="attaching" class="suggestion-extra" :class="{ 'pl-4': label }" :proof="proof" :target="{ claimId: claim.id }" :what="`${claim.name}, ${title}, ${rm(claim.amountSen)}`" :person-id="view.person.id" :year="view.year" kind="claim" />
      <ClaimantNotice v-if="blocked && claim.claimantProblem" class="suggestion-extra" :class="{ 'pl-4': label }" :problem="claim.claimantProblem" :year="view.year" />
    </template>
    <UModal v-model:open="editing" title="Change this claim" :description="claim.name">
      <template #body>
        <section v-if="needs" class="mb-5 space-y-3 notice" aria-label="What this claim still needs">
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
