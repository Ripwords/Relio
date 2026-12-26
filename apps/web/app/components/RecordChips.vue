<script setup lang="ts" generic="T extends string">
import type { Chip } from '~~/shared/records'

const { chips, label } = defineProps<{ chips: Chip<T>[], label: string }>()
const chosen = defineModel<T | null>({ required: true })
</script>

<template>
  <!-- One line that scrolls sideways, out to the edges of a phone. The padding keeps the focus ring from being cut off. -->
  <div role="group" :aria-label="label" class="-mx-4 flex gap-2 overflow-x-auto px-4 py-1">
    <button
      v-for="chip in chips" :key="chip.value" type="button" :aria-pressed="chip.value === chosen"
      class="flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-elevated px-4 text-sm font-medium text-default outline-primary hover:bg-accented focus-visible:outline-2 focus-visible:outline-offset-2 aria-pressed:bg-inverted aria-pressed:text-inverted"
      @click="chosen = chip.value"
    >
      {{ chip.label }}<span class="tabular-nums opacity-70">{{ chip.count }}</span>
    </button>
  </div>
</template>
