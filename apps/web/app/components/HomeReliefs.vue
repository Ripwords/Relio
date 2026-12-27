<script setup lang="ts">
import type { YearView } from '~~/server/services/year'

/** Each relief this person can use, as a bar of what is used against its limit. The long tail is folded away. */
const { view, today } = defineProps<{ view: YearView, today: string }>()
const open = computed(() => today <= lastSpendingDay(view.year))
const found = computed(() => reliefBars(view, open.value))
const all = ref(false)
const shown = computed(() => all.value ? found.value.bars : found.value.bars.slice(0, found.value.lead))
/** A filed year takes no more claims. */
const link = (code: string | null) => code && !view.filed ? { path: '/add', query: { change: 'claim', relief: code } } : null
</script>

<template>
  <section v-if="found.bars.length" aria-labelledby="home-reliefs">
    <div class="flex flex-wrap items-baseline justify-between gap-x-4">
      <h2 id="home-reliefs" class="font-medium text-highlighted">Reliefs</h2>
      <p class="text-sm text-muted">{{ open ? `Still open until ${shortDay(lastSpendingDay(view.year))}` : `What you used in ${view.year}` }}</p>
    </div>
    <ul class="mt-1 divide-y divide-default">
      <li v-for="bar in shown" :key="bar.name">
        <component :is="link(bar.code) ? resolveComponent('NuxtLink') : 'div'" :to="link(bar.code) ?? undefined" class="block py-3" :aria-label="link(bar.code) ? `Add a claim under ${bar.name}` : undefined">
          <span class="flex items-baseline justify-between gap-3">
            <span class="min-w-0 text-highlighted">{{ bar.name }}</span>
            <span class="money shrink-0 text-sm text-default">{{ rm(bar.usedSen) }}<span v-if="bar.capSen !== null" class="text-muted"> / {{ rm(bar.capSen) }}</span></span>
          </span>
          <svg class="mt-2 block h-2 w-full" viewBox="0 0 100 2" preserveAspectRatio="none" aria-hidden="true">
            <rect width="100" height="2" rx="0.6" class="fill-(--ui-bg-accented)" />
            <rect v-if="bar.share > 0" :width="Math.max(1.5, bar.share)" height="2" rx="0.6" class="fill-(--ui-primary)" />
          </svg>
          <span v-if="reliefRoom(bar, open)" class="mt-1.5 block text-sm text-muted">{{ reliefRoom(bar, open) }}</span>
        </component>
      </li>
    </ul>
    <UButton v-if="!all && found.bars.length > shown.length" :label="`Show all ${found.bars.length}`" color="neutral" variant="link" class="px-0" @click="all = true" />
    <p v-if="found.automaticSen > 0" class="mt-1 text-sm text-muted">{{ rm(found.automaticSen) }} more is counted for you automatically. <NuxtLink to="/year" class="text-default underline decoration-muted underline-offset-4">See every relief</NuxtLink></p>
  </section>
</template>
