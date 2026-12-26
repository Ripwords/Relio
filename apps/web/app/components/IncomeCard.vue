<script setup lang="ts">
import type { SourceInYear } from '~~/server/services/income'
import { payIn } from '~~/shared/pay'

export type IncomeAction = 'pay' | 'bonus' | 'leftJob' | 'payment' | 'cost' | 'edit'
const { source, year, today } = defineProps<{ source: SourceInYear, year: number, today: string }>()
const emit = defineEmits<{ open: [action: IncomeAction, entryId?: string] }>()
const { act, busy } = useAct()
const all = ref(false)

const kind = computed(() => source.kind === 'job' ? 'Job' : source.kind === 'other' ? 'Other income'
  : source.isRegular === null ? 'Side work' : source.isRegular ? 'Regular side work' : 'One-off work')
interface Line { id: string, action: IncomeAction, text: string, detail: string | null, amount: string }
const lines = computed((): Line[] => [
  ...payIn(year, source).map(({ line, from, to }): Line => ({ id: line.id, action: 'pay', text: periodText(from, to, year).replace(/^f/, 'F'), detail: null, amount: `${rm(line.monthlySen)} a month` })),
  ...source.events.filter(e => e.kind !== 'rate').map((e): Line => ({
    id: e.id, action: e.kind === 'bonus' ? 'bonus' : e.kind === 'cost' ? 'cost' : 'payment',
    text: e.label ?? incomeEvent[e.kind].label, detail: e.label && e.kind === 'cost' ? `${shortDay(e.date)}, cost` : shortDay(e.date),
    amount: rm(e.kind === 'cost' ? -e.amountSen : e.amountSen),
  })),
])
// A job's pay lines come first and matter most, so only long lists of payments are shortened.
const hidden = computed(() => source.kind === 'job' || all.value || lines.value.length <= 6 ? 0 : lines.value.length - 5)
const overridden = computed(() => source.basis === 'entered' && source.entriesSen !== null)
const actions = computed((): { action: IncomeAction, label: string }[] => source.kind !== 'job'
  ? [{ action: 'payment', label: 'Add payment' }, { action: 'cost', label: 'Add cost' }]
  : [
      { action: 'pay', label: source.pay.length ? 'Pay changed' : 'Enter monthly pay' }, { action: 'bonus', label: 'Bonus' },
      ...(source.endDate ? [] : [{ action: 'leftJob' as const, label: 'I left' }]),
      ...(source.basis !== 'ea' && today > `${year}-12-31` ? [{ action: 'edit' as const, label: 'Enter EA form' }] : []),
    ])
</script>

<template>
  <article :id="`income-${source.id}`" class="scroll-mt-6 space-y-3 rounded-xl border border-default p-4">
    <div class="flex items-start justify-between gap-4">
      <div class="min-w-0">
        <h2 class="font-medium break-words text-highlighted">{{ source.name }}</h2>
        <p class="text-sm text-muted">{{ kind }}<template v-if="source.endDate">, ended {{ day(source.endDate) }}</template></p>
      </div>
      <div v-if="source.basis !== 'unknown'" class="max-w-1/2 shrink-0 text-right">
        <p class="font-medium whitespace-nowrap text-highlighted tabular-nums">{{ rm(source.sen) }}</p>
        <p class="text-sm text-muted">{{ incomeBasis[source.basis] }}</p>
      </div>
      <p v-else class="shrink-0 text-sm text-muted">{{ incomeBasis.unknown }}</p>
    </div>

    <div v-if="lines.length">
      <UButton v-if="hidden" :label="`Show ${hidden} earlier`" color="neutral" variant="link" class="px-0" @click="all = true" />
      <ul class="divide-y divide-default border-y border-default">
        <li v-for="line in lines.slice(hidden)" :key="line.id">
          <button type="button" class="flex min-h-11 w-full items-center gap-3 py-2 text-left" @click="emit('open', line.action, line.id)">
            <span class="min-w-0 grow"><span class="block break-words">{{ line.text }}</span><span v-if="line.detail" class="block text-sm text-muted">{{ line.detail }}</span></span>
            <span class="shrink-0 whitespace-nowrap tabular-nums">{{ line.amount }}</span>
            <UIcon name="i-lucide-pencil" class="size-4 shrink-0 text-dimmed" />
            <span class="sr-only">Change</span>
          </button>
        </li>
      </ul>
    </div>

    <div v-if="overridden" class="flex flex-col items-start gap-2">
      <p class="text-sm text-muted">The total you entered is used. The payments and costs above are not counted.</p>
      <UButton :label="`Use payments and costs (${rm(Math.max(0, source.entriesSen ?? 0))})`" color="neutral" variant="outline" :loading="busy" @click="act(() => send(`/api/income/${source.id}/year/${year}`, 'PUT', { totalSen: null }), 'Saved')" />
    </div>
    <p v-else-if="source.basis === 'entries' && (source.entriesSen ?? 0) < 0" class="text-sm text-muted">Costs are {{ rm(-(source.entriesSen ?? 0)) }} more than payments. {{ lossText(source.kind === 'side' && source.isRegular === true) }}</p>
    <p v-else-if="source.basis === 'ea' && lines.length" class="text-sm text-muted">The EA form total is used, so the pay and bonuses above are not added to it.</p>

    <div class="flex flex-wrap gap-2">
      <UButton v-for="a in actions" :key="a.label" :label="a.label" color="neutral" variant="outline" @click="emit('open', a.action)" />
      <UButton label="Edit" color="neutral" variant="ghost" class="ml-auto" :aria-label="`Edit ${source.name}`" @click="emit('open', 'edit')" />
    </div>
  </article>
</template>
