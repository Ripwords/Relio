<script setup lang="ts">
import { payPeriods } from '~~/shared/pay'

/** A whole job at once: pay with its changes, bonuses, the last day and the EA form. */
const { personId, year, today } = defineProps<{ personId: string, year: number, today: string }>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()

let key = 0
const line = () => ({ key: key++, date: '', sen: null as number | null })
const name = ref('')
const pay = ref([line()])
const bonuses = ref<ReturnType<typeof line>[]>([])
const left = ref(false)
const lastDay = ref('')
const figures = ref<EaFigures>({ totalSen: null, pcbSen: null, epfSen: null, socsoSen: null })

const endDate = computed(() => left.value && isDay(lastDay.value) ? lastDay.value : null)
const dated = computed(() => pay.value.filter(p => isDay(p.date)).map(p => ({ key: p.key, from: p.date })))
const started = computed(() => dated.value.map(p => p.from).sort()[0] ?? '')
const periods = computed(() => new Map(payPeriods(dated.value, started.value, endDate.value).map(p => [p.line.key, periodText(p.from, p.to, year)])))

async function save(): Promise<void> {
  const hasFigures = Object.values(figures.value).some(sen => sen !== null)
  const ok = await act(() => send('/api/income', 'POST', {
    personId, kind: 'job', name: name.value, startDate: started.value, endDate: endDate.value,
    pay: pay.value.flatMap(p => p.sen === null ? [] : [{ from: p.date, monthlySen: p.sen }]),
    bonuses: bonuses.value.map(b => ({ date: b.date, amountSen: b.sen })),
    ...(hasFigures ? { figures: { year, ...figures.value } } : {}),
  }), 'Job added')
  if (ok) emit('done')
}
</script>

<template>
  <form class="space-y-5" @submit.prevent="save">
    <p class="text-sm text-muted">A promotion at the same employer is a pay change. A new employer is a new job.</p>
    <UFormField label="Employer"><UInput v-model="name" class="w-full" required maxlength="120" autofocus /></UFormField>

    <fieldset v-for="(p, i) in pay" :key="p.key" class="space-y-2">
      <legend class="sr-only">{{ i ? `Pay change ${i}` : 'Starting pay' }}</legend>
      <div class="grid gap-3 sm:grid-cols-2">
        <UFormField :label="i ? 'New pay from' : 'From'"><UInput v-model="p.date" type="date" class="w-full" required min="1960-01-01" /></UFormField>
        <UFormField label="Monthly pay before deductions"><MoneyInput v-model="p.sen" :required="pay.length > 1" /></UFormField>
      </div>
      <div class="flex items-center justify-between gap-3">
        <p class="min-w-0 text-sm text-muted" aria-live="polite">
          <template v-if="periods.get(p.key)"><span v-if="p.sen !== null">{{ rm(p.sen) }} a month, </span>{{ periods.get(p.key) }}</template>
          <template v-else-if="isDay(p.date)">This pay never applied. Check the dates.</template>
          <template v-else-if="!i">The day you started. If that was before {{ year }}, 1 January {{ year }} is enough.</template>
        </p>
        <UButton v-if="i" icon="i-lucide-trash-2" color="neutral" variant="ghost" :aria-label="`Remove pay change ${i}`" @click="pay.splice(i, 1)" />
      </div>
    </fieldset>
    <UButton label="Add a promotion or pay change" icon="i-lucide-plus" color="neutral" variant="outline" @click="pay.push(line())" />

    <fieldset v-for="(b, i) in bonuses" :key="b.key" class="space-y-2">
      <legend class="sr-only">Bonus {{ i + 1 }}</legend>
      <div class="grid gap-3 sm:grid-cols-2">
        <UFormField label="Bonus paid on"><UInput v-model="b.date" type="date" class="w-full" required :min="started || '1960-01-01'" /></UFormField>
        <UFormField label="Bonus before deductions"><MoneyInput v-model="b.sen" required /></UFormField>
      </div>
      <div class="flex justify-end"><UButton icon="i-lucide-trash-2" color="neutral" variant="ghost" :aria-label="`Remove bonus ${i + 1}`" @click="bonuses.splice(i, 1)" /></div>
    </fieldset>
    <div><UButton label="Add a bonus" icon="i-lucide-plus" color="neutral" variant="outline" @click="bonuses.push(line())" /></div>

    <UCheckbox v-model="left" label="I no longer work here" />
    <UFormField v-if="left" label="Last day"><UInput v-model="lastDay" type="date" class="w-full" required :min="started || '1960-01-01'" /></UFormField>

    <EaFields v-model="figures" :year="year" :open="today > `${year}-12-31`" />
    <UButton type="submit" size="lg" block label="Add job" :loading="busy" />
  </form>
</template>
