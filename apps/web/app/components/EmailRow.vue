<script setup lang="ts">
const { find, thisYear, faded = false } = defineProps<{ find: EmailItem, thisYear: number, faded?: boolean }>()
const emit = defineEmits<{ open: [] }>()
const lines = computed(() => emailLines(find, thisYear))
</script>

<template>
  <button type="button" class="value-row with-action min-h-14 grow rounded-lg px-2 py-2 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary" @click="emit('open')">
    <span class="min-w-0 grow" :class="{ 'opacity-60': faded }">
      <span class="block truncate text-highlighted">{{ lines.lead }}</span>
      <span class="block truncate text-sm text-muted">{{ lines.detail }}</span>
      <span v-if="find.locked" class="flex items-center gap-1 text-sm text-muted"><UIcon name="i-lucide-lock" class="size-4" />Locked</span>
    </span>
    <span v-if="find.totalSen !== null" class="money" :class="{ 'opacity-60': faded }">{{ rm(find.totalSen) }}</span>
    <UIcon name="i-lucide-chevron-right" class="col-start-3 size-4 text-dimmed" />
  </button>
</template>
