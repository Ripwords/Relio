<script setup lang="ts">
import type { JudgedClaim, YearView } from '~~/server/services/year'

const { claim, view } = defineProps<{ claim: JudgedClaim, view: YearView }>()
const { act, busy } = useAct()
const confirm = useConfirm()
const editing = ref(false)
const needs = computed(() => claim.status === 'confirmed' && result.value !== 'ineligible' && result.value !== 'notInThisYear' && !claim.documentIds.length ? claim.expects.map(k => documentLabels[k].toLowerCase()).join(' and ') : '')
/** Who it was for changes whether it counts, so confirming asks when nobody has said. */
const unsure = computed(() => claim.status === 'suggested' && (claim.claimant === null || (claim.claimant === 'child' && !claim.childId)))
const result = computed(() => (claim.status === 'confirmed' ? view.confirmed : view.possible).claims.find(c => c.id === claim.id)?.status)
const note = computed(() => {
  const who = claim.childId ? view.children.find(c => c.id === claim.childId)?.name : claim.claimant && claim.claimant !== 'self' ? claimantLabels[claim.claimant] : null
  return [...claim.vendors, who, claim.note].filter(Boolean).join(', ')
})
async function accept(): Promise<void> {
  if (unsure.value) editing.value = true
  else await act(() => send(`/api/claims/${claim.id}/confirm`, 'POST'), 'Confirmed')
}
async function remove(): Promise<void> {
  if (await confirm('Remove this claim?', 'Its documents stay in Records.', 'Remove') && await act(() => send(`/api/claims/${claim.id}`, 'DELETE'), 'Removed')) editing.value = false
}
</script>

<template>
  <div class="flex items-center gap-3 py-2">
    <button type="button" class="min-h-11 min-w-0 grow text-left" @click="editing = true">
      <span class="block text-highlighted">{{ claim.name }}</span>
      <span v-if="note" class="block text-sm text-muted">{{ note }}</span>
      <span v-if="view.off.includes(claim.code)" class="block text-sm text-muted">Not counted. You switched this relief off.</span>
      <span v-else-if="claim.unmet" class="block text-sm text-warning">Not counted. It counts only if {{ claim.unmet }}.</span>
      <span v-else-if="result === 'notInThisYear'" class="block text-sm text-warning">Not counted. This relief does not exist in {{ view.year }}.</span>
      <span v-else-if="result === 'needsInfo' && !unsure" class="block text-sm text-muted">Not counted until a question is answered.</span>
      <span v-if="needs" class="block text-sm text-muted">Still needs: {{ needs }}</span>
    </button>
    <span class="shrink-0 tabular-nums">{{ rm(claim.amountSen) }}</span>
    <UButton v-if="claim.status === 'suggested'" label="Confirm" variant="soft" :loading="busy" @click="accept" />
    <UModal v-model:open="editing" :title="claim.status === 'suggested' ? 'Confirm this claim' : 'Change this claim'" :description="claim.name">
      <template #body>
        <ClaimForm :person-id="view.person.id" :year="view.year" :claim="claim" :children="view.children" @done="editing = false" />
        <UButton label="Remove claim" color="error" variant="ghost" block class="mt-3" @click="remove" />
      </template>
    </UModal>
  </div>
</template>
