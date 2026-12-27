<script setup lang="ts">
import type { SourceInYear } from '~~/server/services/income'
import { countOf, sumOf, type TransferGroup } from '~~/shared/transfers'

const { personId, year, sources } = defineProps<{ personId: string, year: number, sources: readonly Pick<SourceInYear, 'id' | 'kind' | 'name'>[] }>()
const request = useRequestFetch()
const { data: groups } = await useAsyncData('transfers', () => request<TransferGroup[]>('/api/transfers', { query: { person: personId, year } }), { watch: [() => personId, () => year] })
/** A payer already answered for comes first: its transfers are suggested, and one press confirms them. */
const waiting = computed(() => {
  const all = (groups.value ?? []).filter(g => g.waiting.length)
  return [...all.filter(g => g.answer), ...all.filter(g => !g.answer)]
})
const sorted = computed(() => (groups.value ?? []).filter(g => !g.waiting.length))
const count = computed(() => waiting.value.reduce((n, g) => n + g.waiting.length, 0))
const sen = computed(() => waiting.value.reduce((n, g) => n + sumOf(g.waiting), 0))
const sortedCount = computed(() => sorted.value.reduce((n, g) => n + g.transfers.length, 0))
</script>

<template>
  <section v-if="groups?.length" id="received" class="scroll-mt-6 space-y-3" aria-label="Money received">
    <template v-if="waiting.length">
      <div>
        <h2 class="text-lg font-semibold text-highlighted">Money received · {{ countOf(count) }} to sort</h2>
        <p class="text-sm text-muted">{{ rm(sen) }} reached your bank account{{ waiting.length > 1 ? ` from ${waiting.length} payers` : '' }}. None of it is income until you say so, once for each payer.</p>
      </div>
      <TransferGroupCard v-for="(g, i) in waiting" :key="`${personId}-${year}-${g.key}`" :group="g" :person-id="personId" :sources="sources" :lead="i === 0" />
    </template>
    <FoldSection v-if="sorted.length" :title="`Money received, sorted (${sortedCount})`" hint="Open a payer to move one transfer or ask about it again.">
      <div class="space-y-3"><TransferGroupCard v-for="g in sorted" :key="`${personId}-${year}-${g.key}`" :group="g" :person-id="personId" :sources="sources" /></div>
    </FoldSection>
  </section>
</template>
