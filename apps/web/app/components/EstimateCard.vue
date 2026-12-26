<script setup lang="ts">
import type { YearView } from '~~/server/services/year'
import { estimateRange } from '~~/shared/year-summary'

const { view } = defineProps<{ view: YearView }>()
// The Year page's summary shows these same figures, so both take them from one place.
const range = computed(() => estimateRange(view))
const high = computed(() => range.value.highSen)
const low = computed(() => range.value.lowSen)
const ranged = computed(() => rmAbout(low.value) !== rmAbout(high.value))
const why = computed(() => estimateWhy(view))
const together = computed(() => filedTogether(view))
/** A pay figure still missing means the total can only go up. */
const partial = computed(() => view.sources.some(s => s.basis === 'unknown'))
/** Without a job's monthly tax deductions, nobody can say what is left to pay. This is the way to them. */
const pcb = computed(() => pcbPrompt(view))
</script>

<template>
  <section class="rounded-xl border border-default p-5" aria-labelledby="estimate">
    <h2 id="estimate" class="text-sm text-muted">{{ view.filed ? `Tax filed for ${view.year}` : `Estimated tax for ${view.year}` }}</h2>
    <template v-if="view.filed">
      <p class="mt-1 text-3xl font-semibold tabular-nums text-highlighted">{{ rm(view.filed.taxSen) }}</p>
      <p class="mt-2 text-sm text-muted">Filed on {{ day(view.filed.filedOn) }}</p>
      <p v-if="together" class="mt-1 text-sm text-muted">{{ together }}</p>
    </template>
    <template v-else>
      <p class="mt-1 flex flex-wrap items-baseline gap-x-2 text-2xl font-semibold tabular-nums text-highlighted sm:text-3xl">
        <span class="whitespace-nowrap">{{ rmAbout(low) }}</span>
        <template v-if="ranged"><span class="text-base font-normal text-muted">to</span><span class="whitespace-nowrap">{{ rmAbout(high) }}</span></template>
      </p>
      <p v-if="ranged" class="mt-2 text-sm text-muted">{{ why }}</p>
      <p v-if="partial" class="mt-2 text-sm text-muted">Some income has no amount yet, so this will go up.</p>
      <p v-if="view.balance && !partial" class="mt-2 text-sm">{{ balanceText(view.balance, { deducted: view.pcbSen !== null, instalments: !!view.instalmentsSen }) }}</p>
      <p v-else-if="pcb && !partial" class="mt-2 text-sm text-muted">
        <span v-if="pcb.lead" class="block text-default">{{ pcb.lead }}</span>
        <NuxtLink v-if="pcb.link" :to="pcb.link.to" class="inline-block py-1 font-medium text-primary">{{ pcb.link.label }}</NuxtLink>
        <span v-if="pcb.after" class="block">{{ pcb.after }}</span>
        <NuxtLink v-if="pcb.typeIt" :to="pcb.typeIt" class="inline-block py-1 text-default underline decoration-muted underline-offset-4">Or type the year’s total yourself</NuxtLink>
      </p>
      <p v-if="view.filing && view.next.kind !== 'file'" class="mt-2 text-sm">
        <NuxtLink to="/year#file" class="inline-block py-1 font-medium text-primary">{{ view.filing === 'late' ? `Form ${view.form} was due by ${day(view.dueOnline ?? view.due)}` : `File Form ${view.form} by ${day(view.due)}` }}</NuxtLink>
      </p>
      <p v-if="view.rules.status === 'passed-not-law'" class="mt-2 text-sm text-muted">Based on Budget {{ view.year }}, which Parliament has passed but is not law yet.</p>
    </template>
  </section>
</template>
