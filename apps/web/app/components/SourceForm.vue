<script setup lang="ts">
import type { SourceInYear } from '~~/server/services/income'

/** An income itself, and its figures for one year: the EA form for a job, one total for anything else. */
const { source, year, eaOpen = false } = defineProps<{ source: SourceInYear, year: number, eaOpen?: boolean }>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()
const confirm = useConfirm()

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
async function remove(): Promise<void> {
  if (!await confirm(`Remove ${source.name}?`, `Its ${source.kind === 'job' ? 'pay, bonuses' : 'payments, costs'} and yearly figures go too, in every year. Documents stay in Records.`, 'Remove')) return
  if (await act(() => send(`/api/income/${source.id}`, 'DELETE'), 'Removed')) emit('done')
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
    <UFormField v-if="source.kind !== 'job'" :label="`Total for ${year}, after costs`" :help="source.entriesSen === null ? 'Take off what you spent to earn it. If you made a loss, enter 0.' : 'Only if it differs from your payments and costs. Leave it empty to use those.'"><MoneyInput v-model="figures.totalSen" /></UFormField>
    <div v-if="!oneOff" class="grid gap-3 sm:grid-cols-2">
      <UFormField label="Started"><UInput v-model="startDate" type="date" class="w-full" required min="1960-01-01" /></UFormField>
      <UFormField label="Last day" help="Leave empty if it continues."><UInput v-model="endDate" type="date" class="w-full" :min="startDate" /></UFormField>
    </div>
    <EaFields v-if="source.kind === 'job'" v-model="figures" :year="year" :open="eaOpen" />
    <div class="flex justify-between gap-2">
      <UButton label="Remove" color="error" variant="ghost" @click="remove" />
      <UButton type="submit" label="Save" :loading="busy" />
    </div>
  </form>
</template>
