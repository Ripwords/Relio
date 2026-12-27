<script setup lang="ts">
import type { NamedHabit } from '~~/server/services/repeat-bills'
import type { RepeatOffer } from '~~/shared/repeat-bills'

/** One press that claims an issuer's waiting bills under the relief its other bills are under. Nothing is claimed until it is pressed. */
const { offer, full, busy, children } = defineProps<{
  offer: RepeatOffer<NamedHabit>
  /** The children of the year, to name the one the bills are for. */
  children: readonly { id: string, name: string }[]
  /** The relief is already at its limit, so claiming more lowers no tax. */
  full: boolean
  busy: boolean
}>()
const emit = defineEmits<{ claim: [] }>()
const lines = computed(() => repeatLines(offer, full, children))
</script>

<template>
  <section class="flex flex-col items-start gap-2 rounded-lg bg-elevated p-4" aria-label="Bills you claim the same way">
    <p class="min-w-0 text-highlighted [overflow-wrap:anywhere]">{{ lines.title }}</p>
    <p v-for="note in lines.notes" :key="note" class="min-w-0 text-sm text-muted">{{ note }}</p>
    <UButton
      :label="lines.button" icon="i-lucide-list-checks" :color="full ? 'neutral' : 'primary'" :variant="full ? 'outline' : 'solid'" :loading="busy"
      class="max-w-full text-left" :ui="{ label: 'text-clip whitespace-normal' }" @click="emit('claim')"
    />
    <p class="text-sm text-muted">Each bill gets its own claim for the total on it, and counts at once. You can undo it straight after.</p>
  </section>
</template>
