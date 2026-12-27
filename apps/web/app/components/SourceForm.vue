<script setup lang="ts">
import type { SourceInYear } from '~~/server/services/income'

/** An income itself, and its figures for one year: the EA form for a job, one total for anything else. */
const { source, year, eaOpen = false } = defineProps<{ source: SourceInYear, year: number, eaOpen?: boolean }>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()
const confirm = useConfirm()
const toast = useToast()

const figures = ref<EaFigures>({ ...source.figures })
const name = ref(source.name)
const startDate = ref(source.startDate)
const endDate = ref(source.endDate ?? '')
const regular = ref(source.isRegular === null ? undefined : source.isRegular ? 'yes' : 'no')
const reason = ref(source.oneOffReason ?? '')
const oneOff = computed(() => source.kind === 'side' && regular.value === 'no')

async function save(): Promise<void> {
  const ok = await act(async () => {
    await send(`/api/income/${source.id}`, 'PATCH', {
      name: name.value, endDate: endDate.value || null, ...(startDate.value !== source.startDate ? { startDate: startDate.value } : {}),
      ...(source.kind === 'side' && regular.value ? { isRegular: regular.value === 'yes', oneOffReason: oneOff.value ? reason.value.trim() || null : null } : {}),
    })
    await send(`/api/income/${source.id}/year/${year}`, 'PUT', source.kind === 'job' ? { ...figures.value } : { totalSen: figures.value.totalSen })
  }, 'Saved')
  if (ok) emit('done')
}
/** The total this year had, when the field was emptied: saving then takes it away. */
const clearing = computed(() => source.figures.totalSen !== null && figures.value.totalSen === null ? source.figures.totalSen : null)
const clearingNote = computed(() => {
  if (clearing.value === null) return null
  const then = source.kind === 'job' ? 'Your monthly pay and bonuses are used instead.' : source.entriesSen === null ? `This income then has no amount for ${year}.` : 'Your payments and costs are used instead.'
  return `Saving removes the ${source.kind === 'job' ? 'EA form total' : 'total'} of ${rm(clearing.value)} for ${year}. ${then}`
})

async function remove(): Promise<void> {
  const parts = source.kind === 'job' ? 'pay, bonuses' : 'payments, costs'
  if (!await confirm(`Remove ${source.name}?`, `It stops counting in every year, with its ${parts} and yearly figures. You can put it back from the Income page for 30 days. Documents stay in Records.`, 'Remove')) return
  if (!await act(() => send(`/api/income/${source.id}`, 'DELETE'))) return
  const id = `income-removed-${source.id}`
  toast.add({ id, title: `${source.name} removed`, description: 'It no longer counts in any year.', color: 'success', icon: 'i-lucide-check', duration: 10_000, actions: [{
    label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const,
    onClick: () => { toast.remove(id); void act(() => send(`/api/income/${source.id}/restore`, 'POST'), 'Put back as it was') },
  }] })
  emit('done')
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="save">
    <UFormField :label="source.kind === 'job' ? 'Employer' : 'Name'"><UInput v-model="name" class="w-full" required maxlength="120" /></UFormField>
    <template v-if="source.kind === 'side'">
      <UFormField label="Do you do this regularly?" help="Regular paid work counts as a business, even before you register one. It is reported on Form B.">
        <URadioGroup v-model="regular" :items="[{ label: 'Yes, regularly', value: 'yes' }, { label: 'No, it was a one-off', value: 'no' }]" />
      </UFormField>
      <UFormField v-if="oneOff" label="Why was it a one-off?" hint="Optional" help="LHDN may see it differently, so a short reason helps if they ask."><UInput v-model="reason" class="w-full" maxlength="500" /></UFormField>
    </template>
    <UFormField v-if="source.kind !== 'job'" :label="`Total for ${year}, after costs`" :help="source.entriesSen === null ? totalHelp(source.kind === 'side' && regular === 'yes') : 'Only if it differs from your payments and costs. Leave it empty to use those.'"><MoneyInput v-model="figures.totalSen" /></UFormField>
    <div v-if="!oneOff" class="grid gap-3 sm:grid-cols-2">
      <UFormField label="Started"><UInput v-model="startDate" type="date" class="w-full" required min="1960-01-01" /></UFormField>
      <UFormField label="Last day" help="Leave empty if it continues."><UInput v-model="endDate" type="date" class="w-full" :min="startDate" /></UFormField>
    </div>
    <EaFields v-if="source.kind === 'job'" v-model="figures" :year="year" :open="eaOpen" />
    <p v-if="clearingNote" class="text-sm text-muted" aria-live="polite">{{ clearingNote }}</p>
    <div class="flex justify-end"><UButton type="submit" label="Save" :loading="busy" /></div>
    <div class="border-t border-default pt-3">
      <UButton :label="source.kind === 'job' ? 'Remove this job' : 'Remove this income'" icon="i-lucide-trash-2" color="neutral" variant="ghost" class="-ml-2.5" :disabled="busy" @click="remove" />
    </div>
  </form>
</template>
