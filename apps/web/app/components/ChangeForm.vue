<script setup lang="ts">
import type { SourceInYear } from '~~/server/services/income'

export type Change = 'newJob' | 'leftJob' | 'bonus' | 'pay' | 'side' | 'other'
type Step = 'source' | 'type' | 'name' | 'start' | 'end' | 'date' | 'from' | 'monthly' | 'amount' | 'regular' | 'reason' | 'total'

const { change, personId, year, sources, sourceId } = defineProps<{
  change: Change, personId: string, year: number, today: string, sources: SourceInYear[], sourceId?: string
}>()
const emit = defineEmits<{ done: [], back: [] }>()
const { act, busy } = useAct()

/** Kinds of income the estimate does not work out. */
const notCovered = { dividends: 'Dividends', foreign: 'Income from outside Malaysia', shares: 'Shares or options from an employer', crypto: 'Crypto', llp: 'Profits from an LLP' } as const
const covered = { rent: 'Rent', interest: 'Royalties or taxable interest', else: 'Something else' } as const

const jobs = computed(() => sources.filter(s => s.kind === 'job' && (change !== 'leftJob' || !s.endDate)))
const plans: Record<Change, Step[]> = {
  newJob: ['name', 'start', 'monthly'], leftJob: ['source', 'end'], bonus: ['source', 'date', 'amount'],
  pay: ['source', 'from', 'amount'], side: ['name', 'start', 'regular', 'total'], other: ['type', 'name', 'start', 'total'],
}
const picked = ref<string | undefined>(sourceId ?? (jobs.value.length === 1 ? jobs.value[0]?.id : undefined))
const askSource = !picked.value
const at = ref(0)
const type = ref<keyof typeof notCovered | keyof typeof covered>()
const name = ref('')
const date = ref('')
const sen = ref<number | null>(null)
const regular = ref<'yes' | 'no'>()
const reason = ref('')
const steps = computed(() => plans[change].flatMap((s): Step[] => s === 'source' && !askSource ? [] : s === 'regular' && regular.value === 'no' ? [s, 'reason'] : [s]))
const step = computed(() => steps.value[at.value])

const job = computed(() => sources.find(s => s.id === picked.value))
const outside = computed(() => type.value !== undefined && type.value in notCovered)
const label = computed(() => {
  switch (step.value) {
    case 'source': return 'Which job?'
    case 'type': return 'What kind of income is it?'
    case 'name': return change === 'newJob' ? 'Who is your employer?' : change === 'side' ? 'What do you do?' : 'What should it be called?'
    case 'start': return change === 'newJob' ? 'When did you start?' : 'When did it start?'
    case 'end': return `When was your last day at ${job.value?.name ?? 'this job'}?`
    case 'date': return 'When was it paid?'
    case 'from': return 'From when?'
    case 'monthly': return 'What is your monthly pay before deductions?'
    case 'amount': return change === 'bonus' ? 'How much was the bonus, before deductions?' : 'What is your monthly pay now, before deductions?'
    case 'regular': return 'Do you do this regularly?'
    case 'reason': return 'Why was it a one-off?'
    default: return `How much did you make in ${year}, after costs?`
  }
})
const isDate = computed(() => ['start', 'end', 'date', 'from'].includes(step.value ?? ''))
const isMoney = computed(() => ['monthly', 'amount', 'total'].includes(step.value ?? ''))
const optional = computed(() => step.value === 'monthly' || step.value === 'total' || step.value === 'reason')
const ready = computed(() => {
  if (step.value === 'source') return !!picked.value
  if (step.value === 'type') return !!type.value && !outside.value
  if (step.value === 'name') return !!name.value.trim()
  if (step.value === 'regular') return !!regular.value
  if (isDate.value) return !!date.value
  return optional.value || sen.value !== null
})

function save(): Promise<unknown> {
  switch (change) {
    case 'newJob': return send('/api/income', 'POST', { personId, kind: 'job', name: name.value, startDate: date.value, ...(sen.value !== null ? { monthlySen: sen.value } : {}) })
    case 'leftJob': return send(`/api/income/${picked.value}`, 'PATCH', { endDate: date.value })
    case 'bonus': return send(`/api/income/${picked.value}/events`, 'POST', { kind: 'bonus', date: date.value, amountSen: sen.value })
    case 'pay': return send(`/api/income/${picked.value}/events`, 'POST', { kind: 'rate', date: date.value, amountSen: sen.value })
    default: return send('/api/income', 'POST', {
      personId, kind: change, name: name.value, startDate: date.value,
      ...(change === 'side' ? { isRegular: regular.value === 'yes', oneOffReason: regular.value === 'no' ? reason.value.trim() || null : null } : {}), ...(sen.value !== null ? { year, totalSen: sen.value } : {}),
    })
  }
}
async function next(): Promise<void> {
  if (!ready.value) return
  if (at.value < steps.value.length - 1) {
    if (step.value === 'type' && type.value && type.value !== 'else' && type.value in covered) name.value = covered[type.value as keyof typeof covered]
    at.value++
    return
  }
  if (await act(save, 'Saved')) emit('done')
}
const back = (): void => { if (at.value) at.value--; else emit('back') }
</script>

<template>
  <form class="space-y-5" @submit.prevent="next">
    <UButton type="button" label="Back" icon="i-lucide-arrow-left" color="neutral" variant="ghost" class="-ml-2" @click="back" />
    <div :key="step" class="space-y-3">
      <h1 class="text-xl font-semibold text-highlighted">{{ label }}</h1>
      <URadioGroup v-if="step === 'source'" v-model="picked" :items="jobs.map(j => ({ label: j.name, value: j.id }))" />
      <template v-else-if="step === 'type'">
        <URadioGroup v-model="type" :items="[...Object.entries(covered), ...Object.entries(notCovered)].map(([value, l]) => ({ label: l, value }))" />
        <UAlert v-if="outside" color="warning" variant="subtle" title="The estimate does not cover this" :description="type === 'dividends' ? 'Malaysian dividends up to RM 100,000 a year have no tax to pay. Above that a separate tax applies, which is not worked out here. Keep the vouchers in Records.' : 'Its tax rules are different and are not worked out here. Keep the papers in Records and ask a tax agent.'" />
      </template>
      <UInput v-else-if="step === 'name'" v-model="name" size="lg" class="w-full" maxlength="120" autofocus :aria-label="label" />
      <UInput v-else-if="isDate" v-model="date" type="date" size="lg" class="w-full" :max="change === 'newJob' ? undefined : `${Number(today.slice(0, 4)) + 1}-12-31`" min="1960-01-01" autofocus :aria-label="label" />
      <template v-else-if="step === 'regular'">
        <URadioGroup v-model="regular" :items="[{ label: 'Yes, regularly', value: 'yes' }, { label: 'No, it was a one-off', value: 'no' }]" />
        <p class="text-sm text-muted">Regular paid work counts as a business for tax, even before you register one.</p>
      </template>
      <template v-else-if="step === 'reason'">
        <UInput v-model="reason" size="lg" class="w-full" maxlength="500" placeholder="A single job for a friend" autofocus :aria-label="label" />
        <p class="text-sm text-muted">Optional. LHDN may see one-off work differently, so a short reason helps if they ask.</p>
      </template>
      <template v-else-if="isMoney">
        <MoneyInput v-model="sen" size="lg" autofocus :aria-label="label" />
        <p v-if="step === 'total'" class="text-sm text-muted">Take off what you spent to earn it. Losses are not supported yet, so enter 0 for one. Leave it empty if you don’t know yet.</p>
        <p v-else-if="step === 'monthly'" class="text-sm text-muted">Leave it empty if you don’t know yet.</p>
      </template>
    </div>
    <UButton type="submit" size="lg" block :label="at < steps.length - 1 ? 'Continue' : 'Save'" :loading="busy" :disabled="!ready" />
  </form>
</template>
