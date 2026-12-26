<script setup lang="ts">
import type { Owed } from '~~/server/services/settling'

const { owed, personId, today } = defineProps<{ owed: Owed, personId: string, today: string }>()
const { act, busy } = useAct()
const refund = computed(() => owed.sen < 0)
const settle = () => act(() => send('/api/filings/settled', 'PUT', { personId, year: owed.year, version: owed.version, settled: true }), refund.value ? 'Marked as received' : 'Marked as paid')
</script>

<template>
  <section class="space-y-4 rounded-xl border border-default p-5" :aria-labelledby="`owed-${owed.year}`">
    <div>
      <h2 :id="`owed-${owed.year}`" class="font-medium text-highlighted">{{ refund ? `Expect a ${rm(-owed.sen)} refund for ${owed.year}` : `Pay ${rm(owed.sen)} for ${owed.year}` }}</h2>
      <p v-if="refund" class="mt-1 text-sm text-muted">LHDN pays it into the bank account on your return.</p>
      <p v-else class="mt-1 text-sm" :class="today > owed.due ? 'text-warning' : 'text-muted'">{{ today > owed.due ? `It was due on ${day(owed.due)}.` : `Pay LHDN by ${day(owed.due)}.` }}</p>
      <p v-if="owed.form === 'B' && !owed.hasInstalments" class="mt-1 text-sm text-muted">If you paid instalments to LHDN (CP500), add them on the Income page for {{ owed.year }} first.</p>
    </div>
    <UButton :label="refund ? 'I received it' : 'I paid it'" color="neutral" variant="outline" :loading="busy" @click="settle" />
  </section>
</template>
