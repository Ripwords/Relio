<script setup lang="ts">
import { sideFlags, type PaidHow } from '~~/shared/side-work'

/** Side work or other income, as separate payments and costs or as one total. */
const { kind, personId, year } = defineProps<{ kind: 'side' | 'other', personId: string, year: number }>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()

/** Kinds of income the estimate does not work out. */
const notCovered = { dividends: 'Dividends', foreign: 'Income from outside Malaysia', shares: 'Shares or options from an employer', crypto: 'Crypto', llp: 'Profits from an LLP' } as const
const covered = { rent: 'Rent', interest: 'Royalties or taxable interest', else: 'Something else' } as const
const types = Object.entries({ ...covered, ...notCovered }).map(([value, label]) => ({ value, label }))

let key = 0
const row = (kind: 'paid' | 'cost') => ({ key: key++, kind, date: '', sen: null as number | null, label: '' })
const type = ref<string>()
const name = ref('')
const work = ref<PaidHow>()
const reason = ref('')
const by = ref<'entries' | 'total'>('entries')
const rows = ref([row('paid')])
const total = ref<number | null>(null)

const outside = computed(() => !!type.value && type.value in notCovered)
watch(type, (now, before) => {
  const nameFor = (t?: string): string => types.find(x => x.value === t && t !== 'else')?.label ?? ''
  if (!name.value || name.value === nameFor(before)) name.value = nameFor(now)
})
const isBlank = (r: ReturnType<typeof row>): boolean => !r.date && r.sen === null && !r.label.trim()
const filled = computed(() => rows.value.filter(r => !isBlank(r)))
const netSen = computed(() => filled.value.reduce((n, r) => n + (r.kind === 'cost' ? -1 : 1) * (r.sen ?? 0), 0))
const years = computed(() => [...new Set(filled.value.filter(r => isDay(r.date)).map(r => Number(r.date.slice(0, 4))))].sort())
/** A one-off job paid in parts: a payment left unnamed is saved as the next phase, and the box shows that name. */
const phaseOf = (r: ReturnType<typeof row>): string | undefined =>
  work.value === 'oneOff' && r.kind === 'paid' ? `Phase ${rows.value.filter(x => x.kind === 'paid').indexOf(r) + 1}` : undefined
const elsewhere = computed(() => years.value.filter(y => y !== year))

async function save(): Promise<void> {
  const separate = by.value === 'entries'
  const entries = separate ? filled.value.map(r => ({ kind: r.kind, date: r.date, amountSen: r.sen, label: r.label.trim() || phaseOf(r) || null })) : []
  const [other] = elsewhere.value
  const ok = await act(() => send('/api/income', 'POST', {
    personId, kind, name: name.value, year, entries, totalSen: separate ? null : total.value,
    ...(kind === 'side' && work.value && work.value !== 'job' ? { ...sideFlags(work.value), oneOffReason: work.value === 'oneOff' ? reason.value.trim() || null : null } : {}),
  }), separate && other && !years.value.includes(year) ? `Added to ${other}` : 'Income added')
  if (ok) emit('done')
}
</script>

<template>
  <form class="space-y-5" @submit.prevent="save">
    <UFormField v-if="kind === 'other'" label="What kind of income is it?"><URadioGroup v-model="type" :items="types" required /></UFormField>
    <UAlert v-if="outside" color="warning" variant="subtle" title="The estimate does not cover this" :description="type === 'dividends' ? 'Malaysian dividends up to RM 100,000 a year have no tax to pay. Above that a separate tax applies, which is not worked out here. Keep the vouchers in Records.' : 'Its tax rules are different and are not worked out here. Keep the papers in Records and ask a tax agent.'" />
    <template v-else>
      <UFormField :label="kind === 'side' ? 'What do you do?' : 'Name'" :help="kind === 'side' ? 'Such as freelance design. One entry can hold payments from any number of clients.' : undefined">
        <UInput v-model="name" class="w-full" required maxlength="120" :autofocus="kind === 'side'" />
      </UFormField>
      <template v-if="kind === 'side'">
        <SideWorkChoice v-model="work" required />
        <div v-if="work === 'job'" class="flex flex-col items-start gap-2 notice">
          <p class="text-sm text-default">Work on a payroll is a job, with monthly pay and an EA form. Add it as a job instead.</p>
          <UButton to="/income?change=newJob" label="Add a job" color="neutral" variant="outline" />
        </div>
        <UFormField v-if="work === 'oneOff'" label="Why was it a one-off?" hint="Optional" help="LHDN may see it differently, so a short reason helps if they ask."><UInput v-model="reason" class="w-full" maxlength="500" placeholder="A single job for a friend" /></UFormField>
      </template>

      <template v-if="work !== 'job'">
      <UFormField label="What do you want to enter?">
        <URadioGroup v-model="by" :items="[{ label: 'Each payment and cost', value: 'entries' }, { label: `I only know the total for ${year}`, value: 'total' }]" />
      </UFormField>
      <template v-if="by === 'entries'">
        <fieldset v-for="(r, i) in rows" :key="r.key" class="space-y-3 rounded-lg border border-default p-3">
          <legend class="sr-only">{{ incomeEvent[r.kind].label }} {{ i + 1 }}</legend>
          <div class="flex min-h-8 items-center justify-between gap-3">
            <span class="min-w-0 font-medium text-highlighted">{{ incomeEvent[r.kind].label }}</span>
            <UButton v-if="rows.length > 1" icon="i-lucide-trash-2" color="neutral" variant="ghost" :aria-label="`Remove ${r.kind === 'cost' ? 'cost' : 'payment'} ${i + 1}`" @click="rows.splice(i, 1)" />
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <UFormField label="Date"><UInput v-model="r.date" type="date" class="w-full" min="1960-01-01" :required="!isBlank(r)" /></UFormField>
            <UFormField label="Amount"><MoneyInput v-model="r.sen" :required="!isBlank(r)" /></UFormField>
          </div>
          <UFormField label="What was it for?" hint="Optional"><UInput v-model="r.label" class="w-full" maxlength="120" :placeholder="phaseOf(r)" /></UFormField>
        </fieldset>
        <p class="text-sm text-muted">{{ paidDateHelp(work === 'business') }}</p>
        <p v-if="rows.some(r => r.kind === 'cost')" class="text-sm text-muted">For a cost, {{ costDateHelp.replace(/^U/, 'u') }}</p>
        <div class="flex flex-wrap gap-2">
          <UButton label="Add a payment" icon="i-lucide-plus" color="neutral" variant="outline" @click="rows.push(row('paid'))" />
          <UButton label="Add a cost" icon="i-lucide-minus" color="neutral" variant="outline" @click="rows.push(row('cost'))" />
        </div>
        <div v-if="filled.length" class="space-y-1 text-sm" aria-live="polite">
          <p v-if="filled.length > 1 && !elsewhere.length" class="flex justify-between gap-4 font-medium text-highlighted"><span class="min-w-0">After costs</span><span class="whitespace-nowrap tabular-nums">{{ rm(netSen) }}</span></p>
          <p v-if="elsewhere.length" class="text-muted">Each entry counts in the year of its date, so some of this counts in {{ elsewhere.join(' and ') }}.</p>
          <p v-else-if="netSen < 0" class="text-muted">{{ lossText(work === 'business') }}</p>
        </div>
        <p v-else class="text-sm text-muted">Nothing paid yet? Leave this empty and add payments later.</p>
      </template>
      <UFormField v-else :label="`Total for ${year}, after costs`" :help="totalHelp(work === 'business')"><MoneyInput v-model="total" required /></UFormField>

      <UButton type="submit" size="lg" block label="Add income" :loading="busy" :disabled="kind === 'side' ? !work : !type" />
      </template>
    </template>
  </form>
</template>
