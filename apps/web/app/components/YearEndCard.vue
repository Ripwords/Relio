<script setup lang="ts">
import type { YearEnd } from '~/utils/year-end'

defineProps<{ found: YearEnd, year: number }>()
defineEmits<{ hide: [] }>()
</script>

<template>
  <section class="rounded-xl border border-default p-5" aria-labelledby="year-end">
    <div class="flex items-start justify-between gap-3">
      <h2 id="year-end" class="min-w-0 font-medium text-highlighted">Before 31 December</h2>
      <UButton label="Hide" color="neutral" variant="ghost" class="-my-1.5 -mr-2 shrink-0" @click="$emit('hide')" />
    </div>
    <p class="mt-1 text-sm text-muted">Only what you pay by then lowers your {{ year }} tax.</p>
    <div v-if="found.paid.length" class="mt-4">
      <h3 class="text-sm text-highlighted">Did you pay for any of these in {{ year }}?</h3>
      <ul class="mt-1 divide-y divide-default">
        <li v-for="item in found.paid" :key="item.code">
          <NuxtLink :to="{ path: '/add', query: { change: 'claim', relief: item.code } }" class="flex min-h-12 items-center gap-3 py-2">
            <span class="min-w-0 grow">{{ item.label }}</span>
            <span class="shrink-0 text-sm text-primary">Add</span>
          </NuxtLink>
        </li>
      </ul>
    </div>
    <div v-if="found.save.length" class="mt-4">
      <h3 class="text-sm text-highlighted">If you have money to put away</h3>
      <ul class="mt-1 divide-y divide-default">
        <li v-for="item in found.save" :key="item.code" class="py-3">
          <p>{{ item.label }}</p>
          <p class="mt-0.5 text-sm text-muted">Put in {{ rm(item.leftSen) }} and pay about {{ rmAbout(item.worthSen) }} less tax. {{ item.catch }}</p>
        </li>
      </ul>
      <p class="mt-1 text-sm text-muted">Payments can take a few days to go through, so don’t leave it to the last day.</p>
    </div>
  </section>
</template>
