<script setup lang="ts">
import type { YearView } from '~~/server/services/year'
import { yearSummary, type SummaryPart } from '~~/shared/year-summary'

/** The top of the Year page: where the income goes, the tax on it, and the reliefs most worth adding to. */
const { view, today } = defineProps<{ view: YearView, today: string }>()
const summary = computed(() => yearSummary(view))
const split = computed(() => summary.value.kind === 'split' ? summary.value : null)
/** The year, once it is over and nothing more can be paid for it. */
const ended = computed(() => today > `${view.year}-12-31` ? view.year : undefined)
const ranged = computed(() => !!split.value && !split.value.filed && rmAbout(split.value.tax.lowSen) !== rmAbout(split.value.tax.highSen))
const partial = computed(() => !view.filed && view.sources.some(s => s.basis === 'unknown'))
const together = computed(() => filedTogether(view))
const colour: Record<SummaryPart, string> = { before: 'bg-accented', reliefs: 'bg-primary', taxed: 'bg-inverted' }
</script>

<template>
  <section class="space-y-4" aria-labelledby="year-summary">
    <h2 id="year-summary" class="font-medium text-highlighted">Where your income goes</h2>
    <template v-if="split">
      <p class="text-pretty text-highlighted">{{ summaryHeadline(split) }}</p>
      <!-- Each part grows by its share, so the gaps between them never push the bar wider than the page. -->
      <div role="img" :aria-label="summaryBarLabel(split)" class="flex h-4 gap-0.5 overflow-hidden rounded-md">
        <span v-for="segment in split.segments" :key="segment.part" class="min-w-0 basis-0" :class="colour[segment.part]" :style="{ flexGrow: segment.share }" />
      </div>
      <ul class="space-y-1.5">
        <li v-for="line in summaryLegend(split)" :key="line.part" class="flex items-center gap-2 text-sm">
          <span aria-hidden="true" class="size-3 shrink-0 rounded-sm" :class="colour[line.part]" />
          <span class="min-w-0 grow">{{ line.label }}</span>
          <span class="shrink-0 whitespace-nowrap text-highlighted tabular-nums">{{ line.amount }}</span>
        </li>
      </ul>
      <p v-if="ranged" class="text-sm text-muted">This is the lower figure. {{ estimateWhy(view) }}</p>
      <p v-if="partial" class="text-sm text-muted">Some income has no amount yet, so this will go up.</p>
      <p v-if="together" class="text-sm text-muted">{{ together }}</p>

      <div v-if="split.room.length">
        <h3 class="text-sm font-medium text-highlighted">{{ ended ? 'Not fully used' : 'Still to use' }}</h3>
        <p class="text-sm text-muted">The reliefs that could save you the most. Press one to add a claim.</p>
        <ul class="mt-1 divide-y divide-default">
          <li v-for="relief in split.room" :key="relief.code">
            <NuxtLink :to="{ path: '/add', query: { change: 'claim', relief: relief.code } }" class="flex min-h-14 items-center gap-3 py-2">
              <span class="min-w-0 grow"><span class="block text-highlighted">{{ relief.name }}</span><span class="block text-sm text-muted">{{ roomLine(relief, ended) }}</span></span>
              <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
              <span class="sr-only">Add a claim</span>
            </NuxtLink>
          </li>
        </ul>
      </div>

      <div v-if="split.taxedSen > 0" class="border-y border-default">
        <FoldSection title="How the tax is worked out">
          <p class="text-sm text-muted">
            The taxed part is charged in bands, each at its own rate.
            <template v-if="ranged"> These are the bands of the lower figure.</template>
            <template v-if="!split.bands"> The tax rates were changed after this year was filed, so the bands are not shown.</template>
          </p>
          <ul class="mt-2 space-y-1.5">
            <li v-for="row in summaryRows(split)" :key="row.label" class="flex items-baseline justify-between gap-4 text-sm" :class="row.strong ? 'border-t border-default pt-2 font-medium text-highlighted' : ''">
              <span class="min-w-0">{{ row.label }}</span><span class="shrink-0 whitespace-nowrap tabular-nums">{{ row.amount }}</span>
            </li>
          </ul>
        </FoldSection>
      </div>
    </template>
    <div v-else-if="summary.kind === 'noIncome'" class="flex flex-col items-start gap-3">
      <p class="text-muted">No income is recorded for {{ view.year }} yet. Add it to see your tax and what your reliefs save.</p>
      <UButton to="/income?change=add" label="Add income" />
    </div>
    <div v-else-if="summary.kind === 'noAmount'" class="flex flex-col items-start gap-3">
      <p class="text-muted">Your income for {{ view.year }} has no amount yet, so there is nothing to split.</p>
      <UButton to="/income" label="Add the amount" />
    </div>
    <p v-else-if="summary.kind === 'onSpouse'" class="text-muted">{{ together }}</p>
    <p v-else class="text-muted">Your income for {{ view.year }} comes to nothing, so there is no tax to pay.</p>
  </section>
</template>
