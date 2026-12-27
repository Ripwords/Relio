<script setup lang="ts">
import type { YearBar } from '~~/shared/year-summary'

/** One bar for each tax year, oldest first: its tax, with its reliefs beside it in words. Pressing one opens that year. */
const { bars } = defineProps<{ bars: YearBar[] }>()
const open = defineModel<number>({ required: true })
</script>

<template>
  <section class="panel space-y-2" aria-labelledby="year-bars">
    <h2 id="year-bars" class="font-medium text-highlighted">Your tax by year</h2>
    <!-- The whole row is the button, so a year with a short bar, or none, is as easy to press as any other. -->
    <ul class="space-y-1">
      <li v-for="bar in bars" :key="bar.year">
        <button
          type="button" :aria-current="bar.year === open ? 'true' : undefined" :aria-label="`${bar.year}: ${yearBarLine(bar)}${bar.year === open ? ', the year open now' : '. Open this year'}`"
          class="block min-h-14 w-full rounded-md px-2 py-1.5 text-left outline-primary hover:bg-elevated/60 focus-visible:outline-2 focus-visible:outline-offset-1 aria-[current=true]:bg-elevated"
          @click="open = bar.year"
        >
          <span class="flex flex-wrap items-baseline gap-x-3 text-sm">
            <span class="shrink-0 tabular-nums" :class="bar.year === open ? 'font-semibold text-highlighted' : 'font-medium text-default'">{{ bar.year }}</span>
            <span class="min-w-0" :class="bar.year === open ? 'text-default' : 'text-muted'">{{ yearBarLine(bar) }}</span>
          </span>
          <span aria-hidden="true" class="mt-1.5 block h-2 overflow-hidden rounded-sm bg-accented">
            <span class="block h-full rounded-sm bg-(--chart) transition-[width,opacity]" :class="bar.year === open ? '' : 'opacity-50'" :style="{ width: `${bar.width}%` }" />
          </span>
        </button>
      </li>
    </ul>
  </section>
</template>
