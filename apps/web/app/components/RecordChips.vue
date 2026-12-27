<script setup lang="ts" generic="T extends string">
import type { Chip } from '~~/shared/records'

const { chips, label } = defineProps<{ chips: Chip<T>[], label: string }>()
const chosen = defineModel<T | null>({ required: true })
</script>

<template>
  <div role="group" :aria-label="label" class="flex flex-wrap gap-1">
    <button
      v-for="chip in chips" :key="chip.value" type="button" :aria-pressed="chip.value === chosen"
      class="filter min-w-0 text-left wrap-anywhere"
      @click="chosen = chip.value"
    >
      {{ chip.label }}<span class="tabular-nums">{{ chip.count }}</span>
    </button>
  </div>
</template>
