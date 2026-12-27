<script setup lang="ts">
import type { Owed } from '~~/server/services/settling'

const { owed, personId, today } = defineProps<{ owed: Owed, personId: string, today: string }>()
const emit = defineEmits<{ addPcb: [job: Owed['missingPcb'][number]] }>()
const { act, busy } = useAct()
const sen = computed(() => owed.sen ?? 0)
const refund = computed(() => sen.value < 0)
const missing = computed(() => owed.missingPcb[0])
const settle = () => act(() => send('/api/filings/settled', 'PUT', { personId, year: owed.year, version: owed.version, settled: true }), refund.value ? 'Marked as received' : 'Marked as paid')
</script>

<template>
  <section class="panel flex flex-wrap items-center gap-x-4 gap-y-2" :aria-labelledby="`owed-${owed.year}`">
    <div class="min-w-0 grow basis-72">
      <h2 :id="`owed-${owed.year}`" class="font-medium text-highlighted">{{ missing ? `See what is left to pay for ${owed.year}` : refund ? `Expect a ${rm(-sen)} refund for ${owed.year}` : `Pay ${rm(sen)} for ${owed.year}` }}</h2>
      <p v-if="missing" class="mt-1 text-sm text-muted">Add the tax (PCB) {{ missing.name }} took from pay in {{ owed.year }}. It is on the EA form. Any tax left is due by {{ day(owed.due) }}.</p>
      <p v-else-if="refund" class="mt-1 text-sm text-muted">LHDN pays it into the bank account on your return.</p>
      <p v-else class="mt-1 text-sm" :class="today > owed.due ? 'text-warning' : 'text-muted'">{{ today > owed.due ? `It was due on ${day(owed.due)}.` : `Pay LHDN by ${day(owed.due)}.` }}</p>
      <p v-if="owed.form === 'B' && !owed.hasInstalments" class="mt-1 text-sm text-muted">If you paid instalments to LHDN (CP500), add them on the Income page for {{ owed.year }} first.</p>
    </div>
    <UButton v-if="missing" label="Add the PCB" color="neutral" variant="outline" @click="emit('addPcb', missing)" />
    <UButton v-else :label="refund ? 'I received it' : 'I paid it'" color="neutral" variant="outline" :loading="busy" @click="settle" />
  </section>
</template>
