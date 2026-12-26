<script setup lang="ts">
import type { ReliefResult } from '@relio/tax-engine'
import type { YearView } from '~~/server/services/year'

const { view, today } = defineProps<{ view: YearView, today: string }>()
const { act, busy } = useAct()
const filing = ref(false)
const filedOn = ref(today)
const type = ref<'separate' | 'joint' | 'jointWithSpouse'>('separate')
const over = computed(() => today > `${view.year}-12-31`)

const undo = () => act(() => send('/api/filings/settled', 'PUT', { personId: view.person.id, year: view.year, version: view.filed?.version, settled: false }), 'Undone')

const uncounted = computed(() => view.filed || view.possible.taxSen >= view.confirmed.taxSen ? null
  : view.claims.some(c => c.status === 'suggested') ? 'Confirm the claims still waiting'
    : `Enter the EA form ${view.missingEa.length ? `from ${view.missingEa.map(j => j.name).join(' and ')}` : 'figures'} to count your EPF and SOCSO`)

const byKind = (test: (s: YearView['sources'][number]) => boolean): number => view.sources.filter(test).reduce((n, s) => n + s.sen, 0)
const used = (list: ReliefResult[]): ReliefResult[] => list.filter(r => r.allowedSen > 0)
const figures = computed(() => {
  const a = view.confirmed
  const rows: { label: string, sen: number, strong?: boolean, indent?: boolean }[] = [
    { label: 'Business income', sen: byKind(s => s.kind === 'side' && s.isRegular === true) },
    { label: 'Employment income', sen: byKind(s => s.kind === 'job') },
    { label: 'Other income', sen: byKind(s => s.kind === 'other' || (s.kind === 'side' && s.isRegular !== true)) },
  ].filter(r => r.sen > 0)
  if (a.lossSen) rows.push({ label: 'Income before losses', sen: a.incomeSen }, { label: 'Business loss this year', sen: -a.lossSen })
  rows.push({ label: 'Total income', sen: a.incomeSen - a.lossSen, strong: true })
  if (a.donations.allowedSen) rows.push({ label: 'Approved donations', sen: a.donations.allowedSen })
  for (const r of used(a.reliefs)) {
    rows.push({ label: r.name, sen: r.allowedSen })
    for (const c of used(r.children)) rows.push({ label: c.name, sen: c.allowedSen, indent: true })
  }
  rows.push({ label: 'Total reliefs', sen: a.reliefSen, strong: true }, { label: 'Chargeable income', sen: a.chargeableSen, strong: true }, { label: 'Tax before rebates', sen: a.bandTaxSen })
  for (const [label, sen] of [['Rebate for yourself', a.rebates.selfSen], ['Rebate for your spouse', a.rebates.spouseSen], ['Zakat', a.rebates.zakatSen], ['Departure levy', a.rebates.levySen]] as const) if (sen) rows.push({ label, sen: -sen })
  rows.push({ label: 'Tax for the year', sen: a.taxSen, strong: true })
  if (view.pcbSen !== null) rows.push({ label: 'Monthly tax deductions (PCB)', sen: view.pcbSen })
  return rows
})
async function markFiled(): Promise<void> {
  if (await act(() => send('/api/filings', 'POST', { personId: view.person.id, year: view.year, filedOn: filedOn.value, type: type.value }), 'Marked as filed')) filing.value = false
}
</script>

<template>
  <div class="space-y-4">
    <p v-if="view.filed?.changed" class="text-sm text-warning">These figures now differ from the {{ rm(view.filed.taxSen) }} you filed on {{ day(view.filed.filedOn) }}.</p>
    <div v-if="view.filed?.settledSen" class="flex flex-wrap items-center justify-between gap-x-4 text-sm">
      <p class="min-w-0">{{ view.filed.settledSen < 0 ? `You received a refund of ${rm(-view.filed.settledSen)}.` : `You paid ${rm(view.filed.settledSen)}.` }}</p>
      <UButton label="Undo" color="neutral" variant="ghost" class="-mr-2" :loading="busy" @click="undo" />
    </div>
    <p class="text-sm text-muted">For Form {{ view.form }}, in the order MyTax asks. Only confirmed claims are counted.</p>
    <p v-if="uncounted" class="text-sm text-warning">{{ uncounted }}. The tax would be about {{ rmAbout(view.possible.taxSen) }}.</p>
    <p v-if="view.filed && view.filed.type !== 'separate'" class="text-sm text-muted">You filed together. These figures are for {{ view.person.name }} alone. The joint return is in the summary you can download below.</p>
    <dl class="divide-y divide-default text-sm">
      <div v-for="(row, i) in figures" :key="i" class="flex items-baseline justify-between gap-4 py-2" :class="[row.strong ? 'font-medium text-highlighted' : '', row.indent ? 'pl-4 text-muted' : '']">
        <dt class="min-w-0">{{ row.label }}</dt><dd class="shrink-0 tabular-nums">{{ rm(row.sen) }}</dd>
      </div>
    </dl>
    <div class="flex flex-wrap gap-2">
      <UButton :to="`/api/export?person=${view.person.id}&year=${view.year}`" external label="Download everything" icon="i-lucide-download" color="neutral" variant="outline" />
      <UButton v-if="!view.filed && today <= view.due" :to="`/api/reminder?person=${view.person.id}&year=${view.year}`" external label="Add to calendar" icon="i-lucide-calendar-plus" color="neutral" variant="outline" />
      <UButton v-if="over && view.rules.status === 'law' && (!view.filed || view.filed.changed)" :label="view.filed ? 'Mark as filed again' : 'Mark as filed'" @click="filing = true" />
    </div>
    <UModal v-model:open="filing" title="Mark as filed" :description="`Freezes the ${view.year} figures as you sent them.`">
      <template #body>
        <form class="space-y-4" @submit.prevent="markFiled">
          <UFormField label="Date you filed"><UInput v-model="filedOn" type="date" class="w-full" required :max="today" :min="`${view.year + 1}-01-01`" /></UFormField>
          <UFormField v-if="view.household?.jointAvailable" label="How did you file?"><URadioGroup v-model="type" :items="[{ label: 'Separately', value: 'separate' }, { label: `Together, on ${view.person.name}’s return`, value: 'joint' }, { label: `Together, on ${view.household.spouseName}’s return`, value: 'jointWithSpouse' }]" /></UFormField>
          <UButton type="submit" label="Mark as filed" block :loading="busy" />
        </form>
      </template>
    </UModal>
  </div>
</template>
