<script setup lang="ts">
import type { Owed } from '~~/server/services/settling'
import type { YearView } from '~~/server/services/year'

/** Where the person stands for the year: the one figure that matters most, then what it is made of. */
const { view, today } = defineProps<{ view: YearView, today: string }>()
const emit = defineEmits<{ addPcb: [job: Owed['missingPcb'][number]] }>()
const { act, busy } = useAct()

const stand = computed(() => standOf(view))
const estimate = computed(() => stand.value.kind === 'estimate' ? stand.value : null)
const filed = computed(() => stand.value.kind === 'filed' ? stand.value : null)
const figure = computed(() => estimate.value ? standFigure(estimate.value, view.year) : null)
const tax = computed(() => estimate.value ? aboutRange(estimate.value.tax.lowSen, estimate.value.tax.highSen) : '')
const ranged = computed(() => !!estimate.value && rmAbout(estimate.value.tax.lowSen) !== rmAbout(estimate.value.tax.highSen))
/** The tax already paid settles the figure on top, so the tax itself moves to a line below. */
const settled = computed(() => !!estimate.value?.outcome && estimate.value.outcome !== 'either')
/** Without a job's monthly tax deductions, nobody can say what is left to pay. This is the way to them. */
const pcb = computed(() => {
  const prompt = estimate.value && !estimate.value.partial && !estimate.value.balance ? pcbPrompt(view) : null
  const job = view.sources.find(s => s.id === view.missingPcb[0]?.id)
  // A job still running in a year still running has no figure for the year yet, so nothing is asked for.
  const known = today > lastSpendingDay(view.year) || (!!job?.endDate && job.endDate < today)
  return prompt && (known || !prompt.link) && (prompt.lead || prompt.link) ? prompt : null
})
const keepSen = computed(() => view.asideSen - (view.instalmentsSen ?? 0))
const together = computed(() => filedTogether(view))

const owed = computed(() => filed.value?.owed ?? null)
const owedSen = computed(() => owed.value?.sen ?? 0)
const refund = computed(() => owedSen.value < 0)
const missing = computed(() => owed.value?.missingPcb[0])
const settle = () => act(() => send('/api/filings/settled', 'PUT', { personId: view.person.id, year: view.year, version: owed.value?.version, settled: true }), refund.value ? 'Marked as received' : 'Marked as paid')
/** Pay documents in Records whose figures were never read, so no job can be offered from them yet. */
const payDocuments = computed(() => view.unreadPayslips)
</script>

<template>
  <section class="panel" aria-labelledby="stand">
    <template v-if="filed">
      <template v-if="owed && !missing">
        <h2 id="stand" class="text-sm text-muted">{{ refund ? `Refund to expect for ${view.year}` : `Left to pay for ${view.year}` }}</h2>
        <p class="mt-1 text-3xl font-semibold tabular-nums text-highlighted">{{ rm(Math.abs(owedSen)) }}</p>
        <p v-if="refund" class="mt-2 text-sm text-muted">LHDN pays it into the bank account on your return.</p>
        <p v-else class="mt-2 text-sm" :class="today > owed.due ? 'text-warning' : 'text-muted'">{{ today > owed.due ? `It was due on ${day(owed.due)}.` : `Pay LHDN by ${day(owed.due)}.` }}</p>
      </template>
      <template v-else>
        <h2 id="stand" class="text-sm text-muted">Tax filed for {{ view.year }}</h2>
        <p class="mt-1 text-3xl font-semibold tabular-nums text-highlighted">{{ rm(filed.taxSen) }}</p>
      </template>
      <dl class="mt-3 space-y-1 text-sm">
        <div v-if="owed && !missing" class="flex items-baseline justify-between gap-3"><dt class="min-w-0 text-muted">Tax filed</dt><dd class="money text-default">{{ rm(filed.taxSen) }}</dd></div>
        <div class="flex items-baseline justify-between gap-3"><dt class="min-w-0 text-muted">Filed on</dt><dd class="shrink-0 whitespace-nowrap text-default">{{ day(filed.filedOn) }}</dd></div>
      </dl>
      <p v-if="together" class="mt-2 text-sm text-muted">{{ together }}</p>
      <p v-if="missing && owed" class="mt-2 text-sm text-muted">Add the tax (PCB) {{ missing.name }} took from pay in {{ view.year }} to see what is left. It is on the EA form. Any tax left is due by {{ day(owed.due) }}.</p>
      <p v-if="owed && owed.form === 'B' && !owed.hasInstalments" class="mt-2 text-sm text-muted">If you paid instalments to LHDN (CP500), add them on the Income page first.</p>
      <UButton v-if="missing" label="Add the PCB" color="neutral" variant="outline" class="mt-4" @click="emit('addPcb', missing)" />
      <UButton v-else-if="owed" :label="refund ? 'I received it' : 'I paid it'" color="neutral" variant="outline" class="mt-4" :loading="busy" @click="settle" />
    </template>

    <template v-else-if="estimate && figure">
      <h2 id="stand" class="text-sm text-muted">{{ figure.label }}</h2>
      <p class="mt-1 font-semibold tabular-nums text-highlighted" :class="figure.amount.includes(' to ') ? 'text-xl tracking-tight' : 'text-2xl sm:text-3xl'">{{ figure.amount }}</p>
      <dl v-if="settled && estimate.paidSen !== null" class="mt-3 space-y-1 text-sm">
        <div class="flex items-baseline justify-between gap-3"><dt class="min-w-0 text-muted">Estimated tax</dt><dd class="money text-default">{{ tax }}</dd></div>
        <div class="flex items-baseline justify-between gap-3"><dt class="min-w-0 text-muted">{{ view.instalmentsSen ? 'Paid through PCB and instalments' : 'Paid through PCB' }}</dt><dd class="money text-default">{{ rmAbout(estimate.paidSen) }}</dd></div>
      </dl>
      <p v-else-if="estimate.balance" class="mt-2 text-sm">{{ balanceText(estimate.balance, { deducted: view.pcbSen !== null, instalments: !!view.instalmentsSen }) }}</p>
      <p v-else-if="pcb" class="mt-2 text-sm text-muted">
        <span v-if="pcb.lead" class="block text-default">{{ pcb.lead }}</span>
        <NuxtLink v-if="pcb.link" :to="pcb.link.to" class="inline-flex min-h-11 items-center py-1 font-medium text-primary">{{ pcb.link.label }}</NuxtLink>
        <span v-if="pcb.after" class="block">{{ pcb.after }}</span>
        <NuxtLink v-if="pcb.typeIt" :to="pcb.typeIt" class="inline-flex min-h-11 items-center py-1 text-default underline decoration-muted underline-offset-4">Or type the year’s total yourself</NuxtLink>
      </p>
      <p v-if="estimate.partial" class="mt-2 text-sm text-muted">Some income has no amount yet, so this will go up.</p>
      <p v-if="keepSen > 0" class="mt-2 text-sm text-muted">Set aside about {{ rmAbout(keepSen) }} for tax on side income.</p>
      <p v-if="view.rules.status === 'passed-not-law'" class="mt-2 text-sm text-muted">Based on Budget {{ view.year }}, which Parliament has passed but is not law yet.</p>
      <UCollapsible v-if="ranged" class="mt-1">
        <button type="button" class="group inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary hover:underline">
          Why a range?
          <UIcon name="i-lucide-chevron-down" class="size-4 group-data-[state=open]:rotate-180" />
        </button>
        <template #content><p class="text-sm text-muted">{{ estimateWhy(view) }}</p></template>
      </UCollapsible>
    </template>

    <template v-else>
      <h2 id="stand" class="text-sm text-muted">Tax for {{ view.year }}</h2>
      <p class="mt-1 text-lg font-medium text-highlighted">Not known yet: no income is recorded</p>
      <template v-if="view.jobOffers.length">
        <p class="mt-2 text-sm text-muted">Your payslips show {{ view.jobOffers.length === 1 ? 'a job' : `${view.jobOffers.length} jobs` }}. Add {{ view.jobOffers.length === 1 ? 'it' : 'one' }} and its pay comes from them. Nothing counts until you press, and you can undo it.</p>
        <JobOffers class="mt-3" :offers="view.jobOffers" :person-id="view.person.id" :today="today" solid />
        <NuxtLink to="/income?change=add" class="mt-1 inline-flex min-h-11 items-center py-1 text-sm text-default underline decoration-muted underline-offset-4">Add income another way</NuxtLink>
      </template>
      <template v-else>
        <p class="mt-2 text-sm text-muted">
          <template v-if="payDocuments">{{ plural(payDocuments, 'pay document') }} {{ payDocuments === 1 ? 'is' : 'are' }} in Records, not read yet. Read {{ payDocuments === 1 ? 'it' : 'them' }} there and Relio offers the job {{ payDocuments === 1 ? 'it is' : 'they are' }} from, or add your income yourself.</template>
          <template v-else>Add a job, side income, or anything else you were paid for in {{ view.year }}.</template>
        </p>
        <UButton to="/income?change=add" label="Add income" class="mt-4" />
        <NuxtLink v-if="payDocuments" :to="{ path: '/records', query: { show: 'payslips' } }" class="ml-4 inline-flex min-h-11 items-center py-1 text-sm text-default underline decoration-muted underline-offset-4">Open the pay documents</NuxtLink>
      </template>
    </template>
  </section>
</template>
