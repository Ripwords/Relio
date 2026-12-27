<script setup lang="ts">
import { blockedClaimant } from '~~/shared/claimants'
import type { JudgedClaim, YearView } from '~~/server/services/year'
import type { ClaimState, ClaimSuggestion, NotCounted } from '~~/shared/chat'

const { personId, year, claims, states, notCounted } = defineProps<{
  personId: string
  /** The year in view. A claim for another year says so. */
  year: number
  claims: ClaimSuggestion[]
  states: ClaimState[]
  notCounted: NotCounted[]
}>()
const { act, busy: changing } = useAct()
const ask = useConfirm()

const rows = computed(() => claims.map(c => ({ ...c, state: states.find(s => s.id === c.claimId) })))
const open = computed(() => rows.value.flatMap(({ state }) => state?.status === 'suggested' ? [state] : []))
/** Sorted as everywhere else: what earlier confirmed claims vouch for is ticked to begin with, and nothing counts until the press. */
const { busy: confirming, isTicked, ticked, tick, confirm, outcome } = useConfirmMany(() => personId, () => open.value.flatMap(s => s.sorted ?? []))
const busy = computed(() => changing.value || confirming.value)
const ready = computed(() => open.value.filter(s => s.sorted && !s.sorted.hold))
/** With one claim waiting there is nothing to choose between: one button. */
const only = computed(() => open.value.length === 1 ? open.value[0] : undefined)
/** What the last press had to leave, while it still waits. */
const left = computed(() => open.value.filter(s => outcome.value?.left.includes(s.id)))
const saving = computed(() => savingOf(open.value))
const shared = computed(() => sharedChecks(rows.value.filter(r => r.state?.status === 'suggested')))
const ownCheck = (check: string | null): string | null => shared.value.some(s => s.check === check) ? null : check
type Current = { claim: JudgedClaim, view: YearView }
const editing = shallowRef<Current | null>(null)

/** The claims as they are now. One removed elsewhere is left out. */
async function current(wanted: ClaimState[]): Promise<Current[]> {
  const found: Current[] = []
  for (const y of new Set(wanted.map(s => s.year))) {
    const view = await $fetch<YearView>(`/api/year?person=${personId}&year=${y}`)
    found.push(...view.claims.filter(c => c.status === 'suggested' && wanted.some(s => s.id === c.id)).map(claim => ({ claim, view })))
  }
  return found
}
const edit = (state: ClaimState) => act(async () => { editing.value = (await current([state]))[0] ?? null })
async function remove(id: string): Promise<void> {
  if (await ask('Remove this claim?', 'Its documents stay in Records.', 'Remove') && await act(() => send(`/api/claims/${id}`, 'DELETE'), 'Removed')) editing.value = null
}
</script>

<template>
  <section class="rounded-xl border border-default p-4">
    <div v-if="open.length" class="mb-2 flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <h3 class="text-sm font-medium text-highlighted">{{ open.length > 1 ? 'Suggested claims' : 'Suggested claim' }}</h3>
        <p v-if="ready.length" class="text-sm text-muted">{{ saving ?? `${open.length > 1 ? 'They do not count' : 'It does not count'} until you confirm.` }}</p>
      </div>
      <UButton v-if="ready.length" :label="only ? 'Confirm' : `Confirm ${ticked.length}`" :disabled="!only && !ticked.length" :loading="confirming" @click="confirm(only ? [only.id] : undefined)" />
    </div>
    <p v-if="left.length" class="mb-3 text-sm font-medium text-warning" role="status">{{ confirmedLine(outcome?.confirmed ?? 0, left.length) }} {{ new Intl.ListFormat('en-GB').format(left.map(s => s.name)) }}</p>
    <p v-for="{ check, text } in shared" :key="check" class="mb-3 text-sm wrap-anywhere">{{ text }}</p>
    <ul v-if="rows.length" class="divide-y divide-default">
      <li v-for="{ claimId, label, check, state } in rows" :key="claimId" class="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
        <UCheckbox
          v-if="!only && state?.status === 'suggested' && state.sorted" class="mt-0.5 shrink-0" :model-value="isTicked(state.sorted)" :disabled="!!state.sorted.hold || busy"
          :aria-label="`${label}, ${rm(state.amountSen)}`" @update:model-value="(on: boolean | 'indeterminate') => tick([claimId], on === true)"
        />
        <div class="min-w-0 grow">
          <div class="flex items-baseline justify-between gap-4">
            <p class="min-w-0 wrap-anywhere" :class="state ? 'text-highlighted' : 'text-muted'">{{ label }}</p>
            <p v-if="state" class="shrink-0 tabular-nums">{{ rm(state.amountSen) }}</p>
          </div>
          <p v-if="state" class="text-sm text-muted">{{ state.name }}<template v-if="state.year !== year">, {{ state.year }}</template></p>
          <template v-if="state?.status === 'suggested'">
            <p v-if="state.sorted && reasonsShown(state.sorted).length" class="text-sm" :class="state.sorted.hold ? 'text-warning' : 'text-muted'">{{ reasonsShown(state.sorted).join(' · ') }}</p>
            <ClaimantNotice v-if="state.worth?.refused && blockedClaimant(state.worth.refused)" class="mt-1" :problem="state.worth.refused" :year="state.year" />
            <p v-else-if="shortfall(state)" class="mt-1 text-sm text-warning">{{ shortfall(state) }}</p>
            <p v-if="ownCheck(check)" class="mt-1 text-sm">{{ check }}</p>
            <WhoAnswer v-if="state.sorted?.hold === 'who' && state.sorted.answers.length" class="mt-2" :claim-id="claimId" :answers="state.sorted.answers" :name="label" @answered="tick([claimId], true)" />
            <div class="mt-2 flex flex-wrap items-center gap-2">
              <!-- Confirming both copies of one bill would count it twice, so such a claim waits and this leads to its document. -->
              <UButton v-if="state.sorted?.hold === 'duplicate' && state.sorted.document" label="Check it" color="warning" variant="soft" :aria-label="`Check the document of ${label}`" :to="{ path: '/records', query: { document: state.sorted.document } }" />
              <UButton v-else-if="state.sorted?.document" label="Document" icon="i-lucide-file-text" color="neutral" variant="ghost" :aria-label="`Open the document of ${label}`" :to="{ path: '/records', query: { document: state.sorted.document } }" />
              <UButton label="Edit" color="neutral" variant="ghost" :aria-label="`Edit ${label}`" :disabled="busy" @click="edit(state)" />
              <UButton label="Remove" color="neutral" variant="ghost" :aria-label="`Remove ${label}`" :disabled="busy" @click="remove(claimId)" />
            </div>
          </template>
          <p v-else class="mt-1 text-sm text-muted">{{ state ? 'Confirmed' : 'Removed' }}</p>
        </div>
      </li>
    </ul>
    <ul v-if="notCounted.length" class="space-y-3 text-sm" :class="rows.length ? 'mt-3 border-t border-default pt-3' : ''">
      <li v-for="(line, i) in notCounted" :key="i">
        <p class="wrap-anywhere text-highlighted">Not counted: {{ line.label }}<template v-if="line.amountSen !== null">, {{ rm(line.amountSen) }}</template></p>
        <ClaimantNotice v-if="blockedClaimant(line.reason)" :problem="line.reason" :year="line.year ?? year" />
        <p v-else class="text-muted">{{ line.reason }} {{ line.ask }}</p>
      </li>
    </ul>
    <UModal :open="editing !== null" title="Confirm this claim" :description="editing?.claim.name" @update:open="(o: boolean) => { if (!o) editing = null }">
      <template #body>
        <template v-if="editing">
          <ClaimForm :key="editing.claim.id" :view="editing.view" :claim="editing.claim" @done="editing = null" />
          <UButton label="Remove claim" color="error" variant="ghost" block class="mt-3" @click="remove(editing.claim.id)" />
        </template>
      </template>
    </UModal>
  </section>
</template>
