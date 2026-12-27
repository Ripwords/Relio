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
const { act, busy } = useAct()
const confirm = useConfirm()
const toast = useToast()

const rows = computed(() => claims.map(c => ({ ...c, state: states.find(s => s.id === c.claimId) })))
const open = computed(() => rows.value.flatMap(({ state }) => state?.status === 'suggested' ? [state] : []))
const ready = computed(() => open.value.filter(s => !blockedClaimant(s.worth?.refused)))
const saving = computed(() => savingOf(open.value))
const shared = computed(() => sharedChecks(rows.value.filter(r => r.state?.status === 'suggested')))
const ownCheck = (check: string | null): string | null => shared.value.some(s => s.check === check) ? null : check
type Current = { claim: JudgedClaim, view: YearView }
const editing = shallowRef<Current | null>(null)
/** The claims the last press left unconfirmed, because their document may be kept twice. They stay named until the next press. */
const left = shallowRef<Current[]>([])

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
/** Confirms what can be confirmed, then asks about the first claim nobody has said who it was for. One whose document may be kept twice is left, with the way to that document. */
async function accept(wanted: ClaimState[]): Promise<void> {
  let plan: ReturnType<typeof confirmPlan<Current>> = { confirm: [], ask: null, left: [] }
  let confirmed = 0
  const done = await act(async () => {
    plan = confirmPlan(await current(wanted))
    await finishAll(plan.confirm.map(f => async () => {
      await send(`/api/claims/${f.claim.id}/confirm`, 'POST')
      confirmed++
    }))
  })
  if (confirmed) toast.add({ title: 'Confirmed', color: 'success', icon: 'i-lucide-check', duration: 2500 })
  if (!done) return
  left.value = plan.left
  editing.value = plan.ask
}
async function remove(id: string): Promise<void> {
  if (await confirm('Remove this claim?', 'Its documents stay in Records.', 'Remove') && await act(() => send(`/api/claims/${id}`, 'DELETE'), 'Removed')) editing.value = null
}
</script>

<template>
  <section class="rounded-xl border border-default p-4">
    <div v-if="open.length" class="mb-2 flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <h3 class="text-sm font-medium text-highlighted">{{ open.length > 1 ? 'Suggested claims' : 'Suggested claim' }}</h3>
        <p v-if="ready.length" class="text-sm text-muted">{{ saving ?? `${open.length > 1 ? 'They do not count' : 'It does not count'} until you confirm.` }}</p>
      </div>
      <UButton v-if="ready.length > 1" :label="`Confirm all ${ready.length}`" :loading="busy" @click="accept(ready)" />
    </div>
    <!-- Confirming both copies of one bill would count it twice, so such a claim waits and this leads to its document. -->
    <div v-if="left.length" class="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/25 bg-warning/10 p-3" role="status">
      <p class="min-w-0 text-sm text-default">{{ leftLine(left.length) }} Say which copy to keep, then confirm.</p>
      <div class="flex flex-wrap gap-2">
        <UButton v-for="({ claim }, i) in left" :key="claim.id" :to="{ path: '/records', query: { document: claim.keptTwice } }" :label="left.length > 1 ? `Check ${i + 1}` : 'Check it'" :aria-label="`Check the document of ${claim.name}`" color="warning" variant="soft" />
      </div>
    </div>
    <p v-for="{ check, text } in shared" :key="check" class="mb-3 text-sm wrap-anywhere">{{ text }}</p>
    <ul v-if="rows.length" class="divide-y divide-default">
      <li v-for="{ claimId, label, check, state } in rows" :key="claimId" class="py-3 first:pt-0 last:pb-0">
        <div class="flex items-baseline justify-between gap-4">
          <p class="min-w-0 wrap-anywhere" :class="state ? 'text-highlighted' : 'text-muted'">{{ label }}</p>
          <p v-if="state" class="shrink-0 tabular-nums">{{ rm(state.amountSen) }}</p>
        </div>
        <p v-if="state" class="text-sm text-muted">{{ state.name }}<template v-if="state.year !== year">, {{ state.year }}</template></p>
        <template v-if="state?.status === 'suggested'">
          <ClaimantNotice v-if="state.worth?.refused && blockedClaimant(state.worth.refused)" class="mt-1" :problem="state.worth.refused" :year="state.year" />
          <p v-else-if="shortfall(state)" class="mt-1 text-sm text-warning">{{ shortfall(state) }}</p>
          <p v-if="ownCheck(check)" class="mt-1 text-sm">{{ check }}</p>
        </template>
        <div v-if="state?.status === 'suggested'" class="mt-2 flex flex-wrap items-center gap-2">
          <UButton v-if="!blockedClaimant(state.worth?.refused)" label="Confirm" variant="soft" :aria-label="`Confirm ${label}`" :disabled="busy" @click="accept([state])" />
          <UButton label="Edit" color="neutral" variant="ghost" :aria-label="`Edit ${label}`" :disabled="busy" @click="edit(state)" />
          <UButton label="Remove" color="neutral" variant="ghost" :aria-label="`Remove ${label}`" :disabled="busy" @click="remove(claimId)" />
        </div>
        <p v-else class="mt-1 text-sm text-muted">{{ state ? 'Confirmed' : 'Removed' }}</p>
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
