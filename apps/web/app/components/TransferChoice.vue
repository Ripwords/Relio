<script setup lang="ts">
import type { TransferWhat } from '~~/db/schema'
import type { SourceInYear } from '~~/server/services/income'
import type { Choice } from '~~/server/services/transfers'
import { WHAT_LABEL, type PayerAnswer } from '~~/shared/transfers'

const { payer, sources, start = null, one = false } = defineProps<{
  payer: string | null
  sources: readonly Pick<SourceInYear, 'id' | 'kind' | 'name'>[]
  /** What was said before, to begin from. Nothing is chosen without it. */
  start?: Pick<PayerAnswer, 'what' | 'sourceId' | 'sourceName' | 'isRegular'> | null
  /** The question is about one transfer, not everything from this payer. */
  one?: boolean
}>()
/** The answer once it is complete, null until then. */
const choice = defineModel<Choice | null>({ required: true })

const NEW = 'new'
const sides = computed(() => sources.filter(s => s.kind === 'side'))
const jobs = computed(() => sources.filter(s => s.kind === 'job'))
const what = ref<TransferWhat | undefined>(start?.what)
const side = ref<string | undefined>(start?.what === 'side' ? start.sourceId ?? NEW : undefined)
const job = ref<string | undefined>(start?.what === 'job' ? start.sourceId ?? undefined : undefined)
const name = ref(start?.what === 'side' && !start.sourceId ? start.sourceName ?? payer ?? '' : payer ?? '')
const regular = ref<'yes' | 'no' | undefined>(start?.isRegular == null ? undefined : start.isRegular ? 'yes' : 'no')
/** With no side work yet there is nothing to choose between: it is added new. */
const into = computed(() => sides.value.length ? side.value : NEW)
const fromJob = computed(() => jobs.value.length === 1 ? jobs.value[0]?.id : job.value)

watchEffect(() => {
  choice.value = what.value === 'none' ? { what: 'none' }
    : what.value === 'job' ? (fromJob.value ? { what: 'job', sourceId: fromJob.value } : null)
      : what.value !== 'side' || !into.value ? null
          : into.value !== NEW ? { what: 'side', sourceId: into.value }
              : name.value.trim() && regular.value ? { what: 'side', sourceId: null, name: name.value.trim(), isRegular: regular.value === 'yes' } : null
})

const items = computed(() => [
  { value: 'side', label: WHAT_LABEL.side, description: one ? 'Freelance or part-time work. It becomes a payment of that income.' : 'Freelance or part-time work. Each transfer becomes a payment of that income.' },
  { value: 'job', label: WHAT_LABEL.job, description: 'Your salary reaching the bank. Kept as proof only and never added: that pay is already counted from your payslips or EA form.' },
  { value: 'none', label: WHAT_LABEL.none, description: 'A refund, a gift, a loan, or your own money moved between accounts. Kept in Records and not counted.' },
])
</script>

<template>
  <div class="space-y-4">
    <URadioGroup v-model="what" :legend="one ? 'What is this money?' : payer ? `What is the money from ${payer}?` : 'What is this money?'" :items="items" :ui="{ legend: 'font-medium text-highlighted', label: 'text-base', description: 'text-sm' }" />
    <template v-if="what === 'side'">
      <UFormField v-if="sides.length" label="Which side work?">
        <USelect v-model="side" class="w-full" placeholder="Choose" :items="[...sides.map(s => ({ label: s.name, value: s.id })), { label: 'New side work', value: NEW }]" />
      </UFormField>
      <template v-if="into === NEW">
        <UFormField label="Name of the side work" help="It is added to your income under this name."><UInput v-model="name" class="w-full" maxlength="120" /></UFormField>
        <UFormField label="Do you do this regularly?" help="Regular paid work counts as a business for tax, even before you register one.">
          <URadioGroup v-model="regular" :items="[{ label: 'Yes, regularly', value: 'yes' }, { label: 'No, it was a one-off', value: 'no' }]" />
        </UFormField>
      </template>
    </template>
    <template v-else-if="what === 'job'">
      <div v-if="!jobs.length" class="flex flex-col items-start gap-2 rounded-lg bg-elevated p-3">
        <p class="text-sm text-default">There is no job in your income yet to keep this with.</p>
        <UButton to="/income?change=newJob" label="Add the job" color="neutral" variant="outline" />
      </div>
      <UFormField v-else-if="jobs.length > 1" label="Which job?"><USelect v-model="job" class="w-full" placeholder="Choose" :items="jobs.map(s => ({ label: s.name, value: s.id }))" /></UFormField>
      <p v-else class="text-sm text-muted">Kept with {{ jobs[0]?.name }}.</p>
    </template>
  </div>
</template>
