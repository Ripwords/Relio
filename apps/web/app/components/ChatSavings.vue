<script setup lang="ts">
import { noIdeas, savingRows, savingsTotal, type Savings } from '~~/shared/savings'

/** Ways to pay less tax in one year, as worked out when the reply was written. Every figure is the app's own. */
const { result } = defineProps<{ result: Savings }>()
const emit = defineEmits<{ open: [year: number] }>()
const groups = computed(() => savingRows(result.ideas))
const total = computed(() => savingsTotal(result))
</script>

<template>
  <p v-if="!result.ideas.length" class="text-muted">{{ result.notes[0] ?? noIdeas(result.year) }}</p>
  <section v-else class="rounded-xl border border-default px-4 pt-4 pb-1" :aria-label="`Ways to pay less tax for ${result.year}`">
    <div class="flex items-baseline justify-between gap-3">
      <h3 class="min-w-0 text-sm font-medium text-highlighted">Ways to pay less tax for {{ result.year }}</h3>
      <p class="shrink-0 text-sm text-muted">Tax saved</p>
    </div>
    <CheckList :groups="groups" @open="emit('open', result.year)" />
    <p v-if="total" class="border-t border-default py-3 text-sm text-muted">{{ total }}</p>
    <p v-for="note in result.notes" :key="note" class="border-t border-default py-3 text-sm text-muted">{{ note }}</p>
  </section>
</template>
