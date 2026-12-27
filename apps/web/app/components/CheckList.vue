<script setup lang="ts">
import type { CheckRowGroup } from '~~/shared/checks'

/** Findings or ideas as rows of one grid: each opens the place that solves it, so no row has a button of its own. */
defineProps<{ groups: CheckRowGroup[] }>()
const emit = defineEmits<{ open: [year: number | undefined] }>()
</script>

<template>
  <ul class="suggestion-list single">
    <li v-for="group in groups" :key="group.heading ?? ''" class="col-span-full grid grid-cols-subgrid">
      <h4 v-if="group.heading" class="col-span-full pt-3 text-sm font-medium text-muted">{{ group.heading }} · {{ group.rows.length }}</h4>
      <ul class="col-span-full grid grid-cols-subgrid divide-y divide-default">
        <li v-for="row in group.rows" :key="row.key" class="col-span-full grid grid-cols-subgrid">
          <NuxtLink :to="row.to" class="suggestion-row group rounded-md focus-visible:outline-2 focus-visible:outline-primary" @click="emit('open', row.year)">
            <span class="suggestion-text">
              <span class="min-w-0 text-highlighted group-hover:text-primary">{{ row.title }}</span>
              <span v-if="row.amount" class="money font-medium text-highlighted">{{ row.amount }}</span>
              <span class="more text-sm text-muted">{{ row.detail }}</span>
            </span>
            <UIcon name="i-lucide-chevron-right" class="suggestion-go" />
          </NuxtLink>
        </li>
      </ul>
    </li>
  </ul>
</template>
