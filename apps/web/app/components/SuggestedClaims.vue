<script setup lang="ts">
import type { JudgedClaim, YearView } from '~~/server/services/year'
import { groupSuggestions, tickState } from '~~/shared/suggestion-groups'
import type { Suggested } from '~~/shared/suggestions'
import { suggestionsHeading } from '~~/shared/suggestions'

/**
 * The suggested claims of a year, to tick and confirm in one press. What earlier confirmed claims vouch for is ticked to begin with.
 * The rest says why it is worth a look. Nothing counts until the press.
 */
const { view, ids, openDocument, compact = false, quiet = false, flat = false } = defineProps<{
  view: YearView
  /** Only these claims, when the list is for one document. */
  ids?: readonly string[]
  /** The document this list is shown in, when it is. Its own notice settles a copy, so nothing leads to it. */
  openDocument?: string
  /** Inside a panel, under a heading of its own. */
  compact?: boolean
  /** Among sections that have no frame, it has none either, so its edges are theirs. */
  flat?: boolean
  /** Something else where this is shown is the main thing to do, so the button stands back. */
  quiet?: boolean
}>()

interface Row { claim: JudgedClaim, sorted: Suggested }
const rows = computed(() => view.suggestions.flatMap((sorted): Row[] => {
  const claim = !ids || ids.includes(sorted.id) ? view.claims.find(c => c.id === sorted.id) : undefined
  return claim ? [{ claim, sorted }] : []
}))
const { busy, isTicked, ticked, tick, confirm, outcome } = useConfirmMany(() => view.person.id, () => rows.value.map(r => r.sorted))
const ask = useConfirm()
const { act } = useAct()

/** With one suggestion there is nothing to choose between: the row and one button. */
const only = computed(() => rows.value.length === 1 ? rows.value[0] : undefined)
const tickable = computed(() => rows.value.filter(r => !r.sorted.hold))
const far = computed(() => stickyConfirm(groups.value.reduce((n, g) => n + g.sets.length, 0), compact))
const button = computed(() => ({ label: only.value ? 'Confirm' : `Confirm ${ticked.value.length}`, disabled: !only.value && !ticked.value.length, loading: busy.value }))
const press = (): Promise<void> => confirm(only.value ? [only.value.claim.id] : undefined)
/** What the last press had to leave, while it still waits. */
const left = computed(() => rows.value.filter(r => outcome.value?.left.includes(r.claim.id)))
const groups = computed(() => {
  const rest = rows.value.filter(r => !left.value.includes(r))
  const named = (key: string, title: string, list: Row[]) => {
    const open = list.filter(r => !r.sorted.hold)
    const on = open.filter(r => isTicked(r.sorted)).length
    const items = list.map(r => ({ ...r, note: note(r), detail: detail(r), source: source(r), reasons: reasonsShown(r.sorted) }))
    const sets = groupSuggestions(items, ({ sorted, claim, detail }) => {
      if (key === 'left' || detail || !sorted.bill) return null
      const asks = sorted.hold === 'who' && sorted.answers.length ? JSON.stringify(sorted.answers) : undefined
      return { ...sorted, ...sorted.bill, code: claim.code, amountSen: claim.amountSen, year: view.year, asks }
    })
    return { key, title, open: open.map(r => r.claim.id), all: tickState(on, open.length), sets, count: list.length }
  }
  return [
    named('left', confirmedLine(outcome.value?.confirmed ?? 0, left.value.length), left.value),
    named('right', 'Looks right', rest.filter(r => r.sorted.group === 'right')),
    named('check', 'Check these', rest.filter(r => r.sorted.group === 'check')),
  ].filter(g => g.count)
})
function note({ claim }: Row): string {
  const who = claim.childId ? view.children.find(c => c.id === claim.childId)?.name ?? claimantLabels.child : claim.claimant && claim.claimant !== 'self' ? claimantLabels[claim.claimant] : null
  return [...claim.vendors, who, claim.note].filter(Boolean).join(', ')
}
/** What the short reason leaves out, when the person needs it to act. */
function detail({ claim, sorted }: Row): string | null {
  if (sorted.hold === 'duplicate') return claim.keptTwice === openDocument ? 'Say which copy to keep above.' : null
  if (sorted.hold === 'who') return claim.claimantProblem ?? null
  return sorted.reasons.includes('Would not count') && claim.unmet ? `Counts only if ${claim.unmet}.` : null
}
/** One press from the row to its document: the copy to settle, the receipt to check, or the way to add one. */
function source({ claim, sorted }: Row): { to: { path: string, query: Record<string, string> }, icon: string, label: string } | null {
  if (sorted.hold === 'duplicate') return null
  if (!sorted.document) return { to: { path: '/add', query: { claim: claim.id } }, icon: 'i-lucide-camera', label: `Add a document for ${claim.name}` }
  if (claim.documentIds.includes(openDocument ?? '')) return null
  return { to: { path: '/records', query: { document: sorted.document } }, icon: 'i-lucide-file-text', label: `Open the document of ${claim.name}` }
}

const editing = ref<string | null>(null)
const opened = computed(() => view.claims.find(c => c.id === editing.value && c.status === 'suggested'))
async function remove(id: string): Promise<void> {
  if (await ask('Remove this claim?', 'Its documents stay in Records.', 'Remove') && await act(() => send(`/api/claims/${id}`, 'DELETE'), 'Removed')) editing.value = null
}
</script>

<template>
  <section v-if="rows.length" aria-label="Suggested claims" :class="{ 'rounded-xl border border-default p-5': !compact && !flat }">
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <component :is="compact ? 'h4' : 'h2'" class="min-w-0 font-medium text-highlighted">{{ suggestionsHeading(rows.length) }}</component>
      <UButton v-if="!far && (only ? !only.sorted.hold : tickable.length)" v-bind="button" :variant="quiet ? 'soft' : 'solid'" @click="press" />
    </div>
    <div v-for="group in groups" :key="group.key" class="mt-3">
      <p v-if="group.key === 'left'" class="py-2 text-sm font-medium text-warning" role="status">{{ group.title }}</p>
      <template v-else-if="!only">
        <UCheckbox
          v-if="group.open.length" size="xl" :model-value="group.all" :label="`${group.title} · ${group.count}`" :disabled="busy" class="items-center py-2"
          :ui="{ container: 'shrink-0', wrapper: 'ms-2 sm:ms-3', label: 'text-sm font-medium text-default' }" @update:model-value="on => tick(group.open, on === true)"
        />
        <p v-else class="py-2 text-sm font-medium text-default">{{ group.title }} · {{ group.count }}</p>
      </template>
      <ul class="suggestion-list divide-y divide-default" :class="{ single: only }">
        <SuggestionSet
          v-for="set in group.sets" :key="set.rows[0]?.claim.id" :repeat="set.repeat" :title="set.rows[0]?.claim.name"
          :sorted="set.rows[0]?.sorted" :busy="busy" :ticked="ticked" @tick="tick"
        >
          <div v-for="(row, index) in set.rows" :key="row.claim.id" class="suggestion-row">
            <UCheckbox
              v-if="!only" class="suggestion-tick" size="xl" :model-value="isTicked(row.sorted)" :disabled="!!row.sorted.hold || busy"
              :aria-label="`${row.claim.name}, ${rm(row.claim.amountSen)}${set.repeat ? ', ' + billLabel(row.sorted.bill?.date, index) : ''}`"
              @update:model-value="on => tick([row.claim.id], on === true)"
            />
            <button type="button" class="suggestion-text group" @click="editing = row.claim.id">
              <span class="min-w-0 text-highlighted group-hover:text-primary">{{ set.repeat ? billLabel(row.sorted.bill?.date, index) : row.claim.name }}</span>
              <span class="money">{{ rm(row.claim.amountSen) }}</span>
              <span class="more text-sm text-muted">
                <span v-if="set.repeat && row.claim.note" class="block">{{ row.claim.note }}</span>
                <span v-else-if="!set.repeat && row.note" class="block">{{ row.note }}</span>
                <span v-if="!set.repeat && row.reasons.length" class="block" :class="{ 'text-warning': row.sorted.hold }">{{ row.reasons.join(' · ') }}</span>
                <span v-if="row.detail" class="block">{{ row.detail }}</span>
              </span>
            </button>
            <UButton
              v-if="row.source" class="suggestion-source" :icon="row.source.icon" :to="row.source.to"
              :aria-label="set.repeat ? row.source.label + ', ' + billLabel(row.sorted.bill?.date, index) : row.source.label" color="neutral" variant="ghost"
            />
            <UButton v-if="row.sorted.hold === 'duplicate' && row.claim.keptTwice && row.claim.keptTwice !== openDocument" class="suggestion-extra" label="Check it" color="warning" variant="soft" :to="{ path: '/records', query: { document: row.claim.keptTwice } }" />
            <WhoAnswer v-if="!set.repeat && row.sorted.hold === 'who' && row.sorted.answers.length" class="suggestion-extra" :claim-ids="[row.claim.id]" :answers="row.sorted.answers" :name="row.claim.name" @answered="tick([row.claim.id], true)" />
            <ClaimantNotice v-if="row.sorted.hold === 'nobody' && row.claim.claimantProblem" class="suggestion-extra" :problem="row.claim.claimantProblem" :year="view.year" />
          </div>
        </SuggestionSet>
      </ul>
    </div>
    <!-- With a long list the button stays in reach, above the bar at the bottom of a phone. -->
    <div v-if="far && tickable.length" class="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 mt-2 flex items-center gap-4 border-t border-default bg-default py-3 sm:bottom-0">
      <p class="hidden min-w-0 grow text-sm text-muted sm:block">Only ticked claims are confirmed.</p>
      <UButton v-bind="button" size="lg" :variant="quiet ? 'soft' : 'solid'" class="w-full shrink-0 justify-center sm:w-auto" @click="press" />
    </div>
    <UModal :open="!!opened" title="Confirm this claim" :description="opened?.name" @update:open="(open: boolean) => { if (!open) editing = null }">
      <template #body>
        <template v-if="opened">
          <ClaimForm :key="opened.id" :view="view" :claim="opened" :open-document="openDocument" @done="editing = null" />
          <UButton label="Remove claim" color="error" variant="ghost" block class="mt-3" @click="remove(opened.id)" />
        </template>
      </template>
    </UModal>
  </section>
</template>
