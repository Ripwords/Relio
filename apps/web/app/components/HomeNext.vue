<script setup lang="ts">
import type { YearView } from '~~/server/services/year'

/** The dated steps still ahead for the year, nearest first. A filed year is one line. */
const { view, today, later } = defineProps<{ view: YearView, today: string, /** A later year with something in it, to move on to once this one is filed. */ later?: number }>()
defineEmits<{ open: [year: number] }>()
const steps = computed(() => cycleSteps(view, today).map(step => ({ step, when: stepWhen(step), ...stepText(step, view) })))
const over = computed(() => today > lastSpendingDay(view.year))
const all = ref(false)
// Keep the nearest date and anything in the next month visible, including overdue returns.
const upcoming = computed(() => steps.value.filter(({ step }, i) => !i || step.days <= 30))
const more = computed(() => steps.value.length > upcoming.value.length)
</script>

<template>
  <section class="panel" aria-labelledby="whats-next">
    <h2 id="whats-next" class="font-semibold">What’s next</h2>
    <template v-if="view.filed">
      <p class="mt-1 text-highlighted">{{ view.year }} is filed. Nothing else is due for it.</p>
      <UButton v-if="later" :label="`Open ${later}`" color="neutral" variant="link" class="mt-1 px-0" @click="$emit('open', later)" />
    </template>
    <ol v-else-if="steps.length" class="mt-2 divide-y divide-default">
      <li v-for="({ step, when, label, note }, i) in all ? steps : upcoming" :key="step.key" class="grid grid-cols-[5.25rem_minmax(0,1fr)] items-baseline gap-x-3 py-2.5 first:pt-1 last:pb-0">
        <span class="tabular-nums" :class="step.key === 'late' ? 'font-semibold text-warning' : i === 0 ? 'text-lg font-semibold text-highlighted' : 'text-muted'">{{ when }}</span>
        <span class="min-w-0">
          <span class="block" :class="i === 0 ? 'font-medium text-highlighted' : 'text-default'">{{ label }}</span>
          <span v-if="step.key !== 'late' && step.days <= 30" class="block text-sm text-muted">{{ day(step.date) }}</span>
          <span v-if="note" class="block text-sm text-muted">{{ note }}</span>
          <FormWhy v-if="step.key === 'due' || step.key === 'late'" :view="view" />
          <span v-if="(step.key === 'due' || step.key === 'late') && view.filing" class="flex flex-wrap gap-x-4">
            <NuxtLink to="/year#file" class="inline-block py-1 text-sm font-medium text-primary">See the figures to file</NuxtLink>
            <a v-if="step.key === 'due'" :href="`/api/reminder?person=${view.person.id}&year=${view.year}`" class="inline-block py-1 text-sm text-default underline decoration-muted underline-offset-4">Add to calendar</a>
          </span>
          <NuxtLink v-else-if="step.key === 'ea' && step.sourceId && over" :to="{ path: '/income', query: { change: 'edit', source: step.sourceId } }" class="inline-block py-1 text-sm font-medium text-primary">Have it? Enter its figures</NuxtLink>
        </span>
      </li>
    </ol>
    <p v-else class="mt-1 text-muted">No date is coming up for {{ view.year }}.</p>
    <UButton v-if="more" :label="all ? 'Show fewer dates' : 'Show all dates'" :trailing-icon="all ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" :aria-expanded="all" variant="link" class="mt-1 px-0" @click="all = !all" />
  </section>
</template>
