<script setup lang="ts">
import type { YearView } from '~~/server/services/year'
import { payChanges, payGap } from '~~/shared/pay-levels'

/** The year's income month by month, as it is recorded: monthly pay, bonuses, and side or other income. */
const { view, today } = defineProps<{ view: YearView, today: string }>()
const chart = computed(() => incomeMonths(view.year, view.sources, today))
const parts = [
  { key: 'paySen', label: 'Pay', fill: 'fill-(--ui-primary)', swatch: 'bg-primary' },
  { key: 'bonusSen', label: 'Bonus', fill: 'fill-(--ui-bg-inverted)', swatch: 'bg-inverted' },
  { key: 'sideSen', label: 'Side and other income', fill: 'fill-(--ui-text-dimmed)', swatch: 'bg-(--ui-text-dimmed)' },
] as const
const used = computed(() => parts.filter(p => chart.value.months.some(m => m[p.key] > 0)))
const HEIGHT = 40
/** Each month's parts stacked from the bottom, in the chart's own units. */
const columns = computed(() => chart.value.months.map((m) => {
  let top = HEIGHT
  const stack = parts.flatMap((p) => {
    const height = chart.value.mostSen ? m[p.key] / chart.value.mostSen * HEIGHT : 0
    top -= height
    return height > 0 ? [{ fill: p.fill, y: top, height }] : []
  })
  return { ...m, stack, label: incomeMonthLabel(m) }
}))
const ahead = computed(() => chart.value.months.some(m => m.ahead && m.paySen + m.bonusSen + m.sideSen > 0))
const partial = computed(() => view.sources.some(s => s.basis === 'unknown'))

/** The first job whose payslips show other pay than is recorded: one press when the pay is irregular, the list on its card otherwise. */
const offer = computed(() => {
  for (const slips of view.payslips) {
    const source = view.sources.find(s => s.id === slips.sourceId)
    if (!source) continue
    if (payChanges(view.year, slips.months, source, slips.over)) return { source, gap: null, over: slips.over }
    const gap = payGap(view.year, slips.months, source)
    if (gap) return { source, gap, over: slips.over }
  }
  return null
})
const { act, busy } = useAct()
const takePay = usePayslipPay(act)
async function useAmounts(): Promise<void> {
  const found = offer.value
  if (found?.gap) await takePay(found.source, view.year, { gap: found.gap }, gapTakenLine(found.gap))
}
</script>

<template>
  <section aria-labelledby="home-income">
    <div class="flex items-baseline justify-between gap-4">
      <h2 id="home-income" class="font-medium text-highlighted">Income</h2>
      <p class="money text-default">{{ rm(chart.totalSen) }}<span v-if="partial" class="text-sm text-muted"> so far</span></p>
    </div>
    <template v-if="chart.charted">
      <svg class="mt-3 block h-20 w-full" :viewBox="`0 0 120 ${HEIGHT}`" preserveAspectRatio="none" role="img" :aria-label="`Income by month in ${view.year}. ${columns.map(c => c.label).join('. ')}.`">
        <g v-for="(column, i) in columns" :key="column.month" :opacity="column.ahead ? 0.4 : 1">
          <title>{{ column.label }}</title>
          <rect :x="i * 10 + 1.5" y="0" width="7" :height="HEIGHT" class="fill-(--ui-bg-elevated)" />
          <rect v-for="part in column.stack" :key="part.fill" :x="i * 10 + 1.5" :y="part.y" width="7" :height="part.height" :class="part.fill" />
        </g>
      </svg>
      <div class="mt-1 grid grid-cols-12 text-center text-sm text-muted" aria-hidden="true">
        <span v-for="column in columns" :key="column.month"><span class="sm:hidden">{{ monthName(column.month).slice(0, 1) }}</span><span class="hidden sm:inline">{{ monthName(column.month).slice(0, 3) }}</span></span>
      </div>
      <ul v-if="used.length > 1 || ahead" class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
        <template v-if="used.length > 1">
          <li v-for="part in used" :key="part.key" class="flex items-center gap-1.5"><span aria-hidden="true" class="size-3 rounded-sm" :class="part.swatch" />{{ part.label }}</li>
        </template>
        <li v-if="ahead">Lighter months are still to come</li>
      </ul>
    </template>
    <p v-else class="mt-1 text-sm text-muted">Recorded as a total for the year, so there are no months to show.</p>
    <div v-if="offer" class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <p class="min-w-0 grow basis-48 text-sm text-default">{{ offer.gap ? payGapLine(offer.gap, offer.over) : `Your payslips from ${offer.source.name} show other pay than is recorded.` }}</p>
      <UButton v-if="offer.gap" label="Use payslip amounts" variant="soft" class="shrink-0" :loading="busy" @click="useAmounts" />
      <UButton v-else :to="{ path: '/income', hash: `#income-${offer.source.id}` }" label="See the difference" color="neutral" variant="outline" class="shrink-0" />
    </div>
    <div v-if="view.jobOffers.length" class="mt-3">
      <p class="text-sm text-muted">Your payslips also show {{ view.jobOffers.length === 1 ? 'a job that is' : 'jobs that are' }} not recorded.</p>
      <JobOffers class="mt-2" :offers="view.jobOffers" :person-id="view.person.id" :today="today" />
    </div>
    <NuxtLink to="/income" class="mt-2 inline-block py-1 text-sm font-medium text-primary">Jobs, side work, pay changes and bonuses</NuxtLink>
  </section>
</template>
