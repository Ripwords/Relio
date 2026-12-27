<script setup lang="ts">
import type { YearView } from '~~/server/services/year'
import type { FigureRow } from '~/utils/figures'
import { formWords } from '~~/shared/side-work'

const { view, today } = defineProps<{ view: YearView, today: string }>()
const emit = defineEmits<{ filing: [] }>()
const { act, busy } = useAct()
const filing = ref(false)
const filedOn = ref(today)
const type = ref<'separate' | 'joint' | 'jointWithSpouse'>('separate')
const over = computed(() => today > `${view.year}-12-31`)

const undo = () => act(() => send('/api/filings/settled', 'PUT', { personId: view.person.id, year: view.year, version: view.filed?.version, settled: false }), 'Undone')

const uncounted = computed(() => view.filed || view.possible.taxSen >= view.confirmed.taxSen ? null
  : view.claims.some(c => c.status === 'suggested') ? 'Confirm the claims still waiting'
    : `Enter the EA form ${view.missingEa.length ? `from ${view.missingEa.map(j => j.name).join(' and ')}` : 'figures'} to count your EPF and SOCSO`)

const together = computed(() => {
  const { filed, household: h } = view
  if (filed && filed.type !== 'separate') return `You filed together.${filed.type === 'joint' ? ` The tax for both of you is ${rm(filed.taxSen)}.` : ''} The figures below are for ${view.person.name} alone. The joint return is in the summary you can download.`
  if (filed || h?.best.kind !== 'joint') return null
  return `Filing together saves tax. The tax for both of you is about ${rmAbout(h.best.totalSen)}, on ${h.best.under === view.person.id ? view.person.name : h.spouseName}’s return. The figures below are for ${view.person.name} alone.`
})
const groups = computed(() => figuresToFile(view, { together: together.value !== null }))
const toast = useToast()
// Keyed by amount too, so a figure that changes loses its tick.
const copied = ref(new Set<string>())
const keyOf = (group: string, row: FigureRow): string => `${group}:${row.label}:${row.sen}`
async function copy(group: string, row: FigureRow): Promise<void> {
  try {
    await navigator.clipboard.writeText(copyText(row.sen))
    copied.value.add(keyOf(group, row))
  }
  catch { toast.add({ title: 'Could not copy. Select the amount and copy it yourself.', color: 'error' }) }
}
/** Filing freezes the details, so ones carried from an earlier year and never checked are asked about here, once. */
const same = ref<'yes' | 'no'>()
const unanswered = ref(false)
async function markFiled(): Promise<void> {
  unanswered.value = view.carriedFrom !== null && !same.value
  if (unanswered.value) return
  emit('filing')
  const body = { personId: view.person.id, year: view.year, filedOn: filedOn.value, type: type.value, detailsSame: same.value === 'yes' }
  if (await act(() => send('/api/filings', 'POST', body), 'Marked as filed')) filing.value = false
}
const toDetails = ref(false)
function checkDetails(): void {
  toDetails.value = true
  filing.value = false
}
// The page cannot move while the modal is still closing over it.
async function closed(): Promise<void> {
  if (!toDetails.value) return
  toDetails.value = false
  await navigateTo({ path: '/year', hash: '#details' })
  await nextTick()
  document.getElementById('details')?.scrollIntoView({ block: 'start' })
}
</script>

<template>
  <div class="space-y-4">
    <p v-if="view.filed?.changed" class="text-sm text-warning">These figures now differ from the {{ rm(view.filed.taxSen) }} you filed on {{ day(view.filed.filedOn) }}.</p>
    <div v-if="view.filed?.settledSen" class="flex flex-wrap items-center justify-between gap-x-4 text-sm">
      <p class="min-w-0">{{ view.filed.settledSen < 0 ? `You received a refund of ${rm(-view.filed.settledSen)}.` : `You paid ${rm(view.filed.settledSen)}.` }}</p>
      <UButton label="Undo" color="neutral" variant="ghost" class="-mr-2" :loading="busy" @click="undo" />
    </div>
    <FormWhy :view="view" />
    <p class="text-sm text-muted">For {{ formWords(view) }}, in the order MyTax asks. Press an amount to copy it. Only confirmed claims are counted.</p>
    <p v-if="uncounted" class="text-sm text-warning">{{ uncounted }}. The tax would be about {{ rmAbout(view.possible.taxSen) }}.</p>
    <p v-if="together" class="text-sm">{{ together }}</p>
    <section v-for="(group, g) in groups" :key="g" class="text-sm">
      <h3 class="font-medium text-highlighted">{{ group.title }}</h3>
      <dl class="divide-y divide-default">
        <div v-for="(row, i) in group.rows" :key="i" class="flex min-h-11 items-center justify-between gap-4" :class="[row.strong ? 'font-medium text-highlighted' : '', row.indent ? 'pl-4' : '']">
          <dt class="min-w-0 py-2">{{ row.label }}</dt>
          <dd class="shrink-0 tabular-nums">
            <UButton
              v-if="row.typed" color="neutral" variant="ghost" class="-mr-2.5 tabular-nums" :label="rm(row.sen)"
              :trailing-icon="copied.has(keyOf(`${g}`, row)) ? 'i-lucide-check' : 'i-lucide-copy'"
              :aria-label="`${copied.has(keyOf(`${g}`, row)) ? 'Copied' : 'Copy'} ${row.label}, ${rm(row.sen)}`" @click="copy(`${g}`, row)"
            />
            <template v-else>{{ rm(row.sen) }}</template>
          </dd>
        </div>
      </dl>
    </section>
    <div class="flex flex-wrap gap-2">
      <UButton :to="`/api/export?person=${view.person.id}&year=${view.year}`" external label="Download everything" icon="i-lucide-download" color="neutral" variant="outline" />
      <UButton v-if="!view.filed && today <= view.due" :to="`/api/reminder?person=${view.person.id}&year=${view.year}`" external label="Add to calendar" icon="i-lucide-calendar-plus" color="neutral" variant="outline" />
      <UButton v-if="over && view.rules.status === 'law' && (!view.filed || view.filed.changed)" :label="view.filed ? 'Mark as filed again' : 'Mark as filed'" @click="filing = true" />
    </div>
    <UModal v-model:open="filing" title="Mark as filed" :description="`Freezes the ${view.year} figures as you sent them.`" @after:leave="closed">
      <template #body>
        <form class="space-y-4" @submit.prevent="markFiled">
          <UFormField label="Date you filed"><UInput v-model="filedOn" type="date" class="w-full" required :max="today" :min="`${view.year + 1}-01-01`" /></UFormField>
          <UFormField v-if="view.household?.jointAvailable" label="How did you file?"><URadioGroup v-model="type" :items="[{ label: 'Separately', value: 'separate' }, { label: `Together, on ${view.person.name}’s return`, value: 'joint' }, { label: `Together, on ${view.household.spouseName}’s return`, value: 'jointWithSpouse' }]" /></UFormField>
          <UFormField v-if="view.carriedFrom" :label="`Details carried from ${view.carriedFrom}. Still right?`" description="Marital status and your other answers." :error="unanswered && !same ? 'Choose one to go on.' : undefined">
            <URadioGroup v-model="same" :items="[{ label: 'Yes, the same', value: 'yes' }, { label: 'No, check them first', value: 'no' }]" />
          </UFormField>
          <UButton v-if="view.carriedFrom && same === 'no'" label="Check your details" block @click="checkDetails" />
          <UButton v-else type="submit" label="Mark as filed" block :loading="busy" />
        </form>
      </template>
    </UModal>
  </div>
</template>
