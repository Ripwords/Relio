<script setup lang="ts">
import type { YearView } from '~~/server/services/year'

const { view } = defineProps<{ view: YearView }>()
const high = computed(() => view.confirmed.taxSen)
const low = computed(() => Math.min(high.value, view.possible.taxSen))
const ranged = computed(() => rmAbout(low.value) !== rmAbout(high.value))
const why = computed(() => {
  const parts = [
    ...(view.suggested.length ? ['the EPF and SOCSO expected from your pay'] : []),
    ...(view.claims.some(c => c.status === 'suggested') ? ['claims you have not confirmed yet'] : []),
  ]
  return `The lower figure counts ${parts.join(' and ')}.`
})
const together = computed(() => {
  const spouse = view.household?.spouseName ?? 'your spouse'
  if (view.filed?.type === 'joint') return `Together with ${spouse}, for both of you.`
  return view.filed?.type === 'jointWithSpouse' ? `Your income is on ${spouse}’s return, so the tax is there.` : null
})
/** A pay figure still missing means the total can only go up. */
const partial = computed(() => view.sources.some(s => s.basis === 'unknown'))
/** Without this job's monthly tax deductions, nobody can say what is left to pay. */
const noPcb = computed(() => view.missingPcb[0])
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
      <p v-else-if="noPcb && !partial" class="mt-2 text-sm text-muted">
        <NuxtLink :to="{ path: '/income', query: { change: 'edit', source: noPcb.id } }" class="inline-block py-1 font-medium text-primary">Add the PCB taken by {{ noPcb.name }}</NuxtLink>
        <span class="block">Then you can see if you will get a refund.</span>
      </p>
      <p v-if="view.filing && view.next.kind !== 'file'" class="mt-2 text-sm">
        <NuxtLink to="/year#file" class="inline-block py-1 font-medium text-primary">{{ view.filing === 'late' ? `Form ${view.form} was due by ${day(view.dueOnline ?? view.due)}` : `File Form ${view.form} by ${day(view.due)}` }}</NuxtLink>
      </p>
      <p v-if="view.rules.status === 'passed-not-law'" class="mt-2 text-sm text-muted">Based on Budget {{ view.year }}, which Parliament has passed but is not law yet.</p>
    </template>
  </section>
</template>
