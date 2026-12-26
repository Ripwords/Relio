<script setup lang="ts">
import type { MonthSpend } from '~~/shared/records'

/** Twelve bars, January to December: what the receipts of each month add up to. Pressing one shows only that month. */
const { months, summary } = defineProps<{ months: MonthSpend[], summary: string }>()
const chosen = defineModel<number | null>({ required: true })
const picked = computed(() => months.find(m => m.month === chosen.value))
</script>

<template>
  <section class="space-y-2" aria-label="Spending on receipts by month">
    <div class="flex flex-wrap items-center justify-between gap-x-3">
      <p class="min-w-0 py-1.5 text-sm text-muted" aria-live="polite">{{ picked ? monthLabel(picked) : summary }}</p>
      <UButton v-if="picked" label="Show all months" color="neutral" variant="link" class="px-0" @click="chosen = null" />
    </div>
    <!-- The whole column is the button, so a short bar is as easy to press as a tall one. -->
    <div role="group" aria-label="Show one month" class="flex gap-0.5">
      <button
        v-for="m in months" :key="m.month" type="button" :aria-pressed="m.month === chosen" :aria-label="monthLabel(m)" :title="monthLabel(m)"
        class="flex min-w-0 flex-1 flex-col gap-1 rounded-md p-0.5 outline-primary hover:bg-elevated/60 focus-visible:outline-2 focus-visible:outline-offset-1 aria-pressed:ring-2 aria-pressed:ring-inverted aria-pressed:ring-inset"
        @click="chosen = m.month === chosen ? null : m.month"
      >
        <span class="flex h-20 items-end overflow-hidden rounded-sm bg-elevated">
          <span class="w-full rounded-sm bg-primary transition-[height,opacity]" :class="picked && picked !== m ? 'opacity-40' : ''" :style="{ height: `${m.height}%` }" />
        </span>
        <span aria-hidden="true" class="text-center text-sm" :class="m.month === chosen ? 'font-semibold text-highlighted' : 'text-muted'">
          <span class="sm:hidden">{{ monthName(m.month).slice(0, 1) }}</span><span class="hidden sm:inline">{{ monthName(m.month).slice(0, 3) }}</span>
        </span>
      </button>
    </div>
  </section>
</template>
