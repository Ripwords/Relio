<script setup lang="ts">
import type { YearView } from '~~/server/services/year'

/** Why the year is on Form B, or what still decides between BE and B, with the way to change it. Nothing on Form BE. */
const { view } = defineProps<{ view: Pick<YearView, 'formBecause' | 'formOpen'> }>()
const entry = computed(() => view.formOpen ?? view.formBecause)
</script>

<template>
  <span v-if="entry" class="block text-sm text-muted">
    <template v-if="view.formOpen">Form BE or Form B: it depends on whether {{ entry.name }} is a business</template>
    <template v-else>Form B because {{ entry.name }} is marked as a business</template>
    <span aria-hidden="true"> · </span>
    <NuxtLink :to="{ path: '/income', query: { change: 'edit', source: entry.id } }" class="inline-block py-1 font-medium text-primary">{{ view.formOpen ? 'Answer' : 'Change' }}</NuxtLink>
  </span>
</template>
