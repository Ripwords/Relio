<script setup lang="ts">
import { groupSuggestions } from '~~/shared/suggestion-groups'
import { blockedClaimant } from '~~/shared/claimants'
import type { JudgedClaim, YearView } from '~~/server/services/year'
import type { ClaimState, ClaimSuggestion, NotCounted } from '~~/shared/chat'
import { NEEDS_CHILD, type Statement } from '~~/shared/statements'

const { personId, year, claims, states, notCounted, statements = [] } = defineProps<{
  personId: string
  /** The year in view. A claim for another year says so. */
  year: number
  claims: ClaimSuggestion[]
  states: ClaimState[]
  notCounted: NotCounted[]
  /** The premium statements this reply read, as they stand now. */
  statements?: Statement[]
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
// Keep warnings beside the claim they apply to, especially a partial amount at a relief limit.
const sets = computed(() => groupSuggestions(rows.value, ({ state, check }) => {
  if (state?.status !== 'suggested' || !state.sorted?.bill || shortfall(state) || ownCheck(check) || left.value.includes(state)) return null
  return { ...state.sorted, ...state.sorted.bill, year: state.year, code: state.code, amountSen: state.amountSen }
}))
const heading = (state?: ClaimState): string => state ? state.name + (state.year === year ? '' : ', ' + state.year) : ''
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
  <section class="panel">
    <div v-if="open.length" class="mb-2 flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <h3 class="text-sm font-medium text-highlighted">{{ open.length > 1 ? 'Suggested claims' : 'Suggested claim' }}</h3>
        <p v-if="ready.length" class="text-sm text-muted">{{ saving ?? `${open.length > 1 ? 'They do not count' : 'It does not count'} until you confirm.` }}</p>
      </div>
      <UButton v-if="ready.length" variant="outline" :label="only ? 'Confirm' : `Confirm ${ticked.length}`" :disabled="!only && !ticked.length" :loading="confirming" @click="confirm(only ? [only.id] : undefined)" />
    </div>
    <p v-if="left.length" class="mb-3 text-sm font-medium text-warning" role="status">{{ confirmedLine(outcome?.confirmed ?? 0, left.length) }} {{ new Intl.ListFormat('en-GB').format(left.map(s => s.name)) }}</p>
    <p v-for="{ check, text } in shared" :key="check" class="mb-3 text-sm wrap-anywhere">{{ text }}</p>
    <ul v-if="rows.length" class="suggestion-list divide-y divide-default" :class="{ single: open.length < 2 }">
      <SuggestionSet
        v-for="set in sets" :key="set.rows[0]?.claimId" :repeat="set.repeat" :title="heading(set.rows[0]?.state)"
        :sorted="set.rows[0]?.state?.sorted" :busy="busy" :ticked="ticked" @tick="tick"
      >
        <div v-for="({ claimId, label, check, state }, index) in set.rows" :key="claimId" class="suggestion-row">
          <UCheckbox
            v-if="!only && state?.status === 'suggested' && state.sorted" class="suggestion-tick" size="xl" :model-value="isTicked(state.sorted)" :disabled="!!state.sorted.hold || busy"
            :aria-label="`${label}, ${rm(state.amountSen)}${set.repeat ? ', ' + billLabel(state.sorted.bill?.date, index) : ''}`" @update:model-value="on => tick([claimId], on === true)"
          />
          <div class="suggestion-text">
            <p class="min-w-0" :class="state ? 'text-highlighted' : 'text-muted'">{{ label }}</p>
            <p v-if="state" class="money">{{ rm(state.amountSen) }}</p>
            <div class="more text-sm text-muted">
              <p v-if="state">{{ set.repeat ? billLabel(state.sorted?.bill?.date, index) : heading(state) }}</p>
              <p v-if="state?.status !== 'suggested'">{{ state ? 'Confirmed' : 'Removed' }}</p>
              <p v-else-if="!set.repeat && state.sorted && reasonsShown(state.sorted).length" :class="{ 'text-warning': state.sorted.hold }">{{ reasonsShown(state.sorted).join(' · ') }}</p>
            </div>
          </div>
          <template v-if="state?.status === 'suggested'">
            <UButton
              v-if="state.sorted?.document && state.sorted.hold !== 'duplicate'" class="suggestion-source" icon="i-lucide-file-text" color="neutral" variant="ghost"
              :aria-label="`Open the document of ${label}${set.repeat ? ', ' + billLabel(state.sorted.bill?.date, index) : ''}`" :to="{ path: '/records', query: { document: state.sorted.document } }"
            />
            <ClaimantNotice v-if="state.worth?.refused && blockedClaimant(state.worth.refused)" class="suggestion-extra" :problem="state.worth.refused" :year="state.year" />
            <p v-else-if="shortfall(state)" class="suggestion-extra text-sm text-warning">{{ shortfall(state) }}</p>
            <p v-if="ownCheck(check)" class="suggestion-extra text-sm">{{ check }}</p>
            <WhoAnswer v-if="!set.repeat && state.sorted?.hold === 'who' && state.sorted.answers.length" class="suggestion-extra" :claim-ids="[claimId]" :answers="state.sorted.answers" :name="label" @answered="tick([claimId], true)" />
            <div class="suggestion-extra flex flex-wrap items-center gap-2">
              <UButton v-if="state.sorted?.hold === 'duplicate' && state.sorted.document" label="Check it" color="warning" variant="soft" :aria-label="`Check the document of ${label}`" :to="{ path: '/records', query: { document: state.sorted.document } }" />
              <UButton icon="i-lucide-pencil" title="Edit" color="neutral" variant="ghost" :class="{ '-ml-2.5': !(state.sorted?.hold === 'duplicate' && state.sorted.document) }" :aria-label="`Edit ${label}`" :disabled="busy" @click="edit(state)" />
              <UButton icon="i-lucide-trash-2" title="Remove" color="neutral" variant="ghost" :aria-label="`Remove ${label}`" :disabled="busy" @click="remove(claimId)" />
            </div>
          </template>
        </div>
      </SuggestionSet>
    </ul>
    <ul v-if="notCounted.length" class="space-y-3 text-sm" :class="rows.length ? 'mt-3 border-t border-default pt-3' : ''">
      <li v-for="(line, i) in notCounted" :key="i">
        <p class="wrap-anywhere text-highlighted">Not counted: {{ line.label }}<template v-if="line.amountSen !== null">, {{ rm(line.amountSen) }}</template></p>
        <ClaimantNotice v-if="blockedClaimant(line.reason)" :problem="line.reason" :year="line.year ?? year" />
        <p v-else-if="line.reason === NEEDS_CHILD" class="text-muted">{{ line.reason }} <NuxtLink to="/settings#people" class="text-default underline">Add your child in Settings.</NuxtLink></p>
        <p v-else class="text-muted">{{ line.reason }} {{ line.ask }}</p>
      </li>
    </ul>
    <StatementLines v-for="statement in statements" :key="statement.documentId" :statement="statement" :named="statements.length > 1" :class="rows.length || notCounted.length ? 'mt-3 border-t border-default pt-3' : ''" />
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
