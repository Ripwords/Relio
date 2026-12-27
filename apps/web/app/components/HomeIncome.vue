<script setup lang="ts">
import type { YearView } from '~~/server/services/year'
import { payChanges, payGap } from '~~/shared/pay-levels'

/** The year's income month by month, as it is recorded: monthly pay, bonuses, and side or other income. */
const { view, today } = defineProps<{ view: YearView, today: string }>()
const total = computed(() => view.sources.reduce((sum, source) => sum + source.sen, 0))
const partial = computed(() => view.sources.some(source => source.basis === 'unknown'))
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
  <section aria-label="Income">
    <FoldSection :title="partial ? 'Income so far' : 'Income'" :hint="plural(view.sources.length, 'source')" :amount="rm(total)">
      <IncomeMonths :view="view" :today="today" />
      <IncomeLinks class="mt-3 border-t border-default" :view="view" />
      <NuxtLink to="/income" class="inline-flex min-h-11 items-center text-sm font-medium text-primary">Manage income</NuxtLink>
    </FoldSection>
    <div v-if="offer" class="flex flex-wrap items-center gap-x-4 gap-y-2 pb-3">
      <p class="min-w-0 grow basis-48 text-sm text-default">{{ offer.gap ? payGapLine(offer.gap, offer.over) : `Your payslips from ${offer.source.name} show other pay than is recorded.` }}</p>
      <UButton v-if="offer.gap" label="Use payslip amounts" variant="soft" class="shrink-0" :loading="busy" @click="useAmounts" />
      <UButton v-else :to="{ path: '/income', hash: `#income-${offer.source.id}` }" label="See the difference" color="neutral" variant="outline" class="shrink-0" />
    </div>
    <div v-if="view.jobOffers.length" class="pb-3">
      <p class="text-sm text-muted">Your payslips also show {{ view.jobOffers.length === 1 ? 'a job that is' : 'jobs that are' }} not recorded.</p>
      <JobOffers class="mt-2" :offers="view.jobOffers" :person-id="view.person.id" :today="today" />
    </div>
  </section>
</template>
