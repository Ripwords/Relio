<script setup lang="ts">
import type { SourceInYear } from '~~/server/services/income'

/** Figures for one source in one year: the EA form for a job, the net amount for anything else. */
const { source, year } = defineProps<{ source: SourceInYear, year: number }>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()
const confirm = useConfirm()

const total = ref(source.figures.totalSen)
const pcb = ref(source.figures.pcbSen)
const epf = ref(source.figures.epfSen)
const socso = ref(source.figures.socsoSen)
const name = ref(source.name)
const endDate = ref(source.endDate ?? '')
const regular = ref(source.isRegular === null ? undefined : source.isRegular ? 'yes' : 'no')
const reason = ref(source.oneOffReason ?? '')

async function save(): Promise<void> {
  const ok = await act(async () => {
    await send(`/api/income/${source.id}`, 'PATCH', {
      name: name.value, endDate: endDate.value || null, ...(source.kind === 'side' && regular.value ? { isRegular: regular.value === 'yes', oneOffReason: regular.value === 'no' ? reason.value.trim() || null : null } : {}),
    })
    await send(`/api/income/${source.id}/year/${year}`, 'PUT', source.kind === 'job'
      ? { totalSen: total.value, pcbSen: pcb.value, epfSen: epf.value, socsoSen: socso.value }
      : { totalSen: total.value })
  }, 'Saved')
  if (ok) emit('done')
}
async function remove(): Promise<void> {
  if (!await confirm(`Remove ${source.name}?`, 'Its pay, bonuses and yearly figures go too, in every year. Documents stay in Records.', 'Remove')) return
  if (await act(() => send(`/api/income/${source.id}`, 'DELETE'), 'Removed')) emit('done')
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="save">
    <template v-if="source.kind === 'job'">
      <p class="text-sm text-muted">Copy these from the EA form your employer gives you by the end of February {{ year + 1 }}. Leave a box empty until you have it.</p>
      <UFormField label="Total pay for the year" help="Section B total, including bonuses and benefits."><MoneyInput v-model="total" /></UFormField>
      <UFormField label="Monthly tax deductions (PCB)"><MoneyInput v-model="pcb" /></UFormField>
      <UFormField label="EPF you paid"><MoneyInput v-model="epf" /></UFormField>
      <UFormField label="SOCSO and EIS you paid"><MoneyInput v-model="socso" /></UFormField>
    </template>
    <template v-else>
      <UFormField :label="`Earned in ${year}, after costs`" help="Take off what you spent to earn it. Losses are not supported yet, so enter 0 for one."><MoneyInput v-model="total" /></UFormField>
      <UFormField v-if="source.kind === 'side'" label="Do you do this regularly?" help="Regular paid work counts as a business, even before you register one. It is reported on Form B.">
        <URadioGroup v-model="regular" :items="[{ label: 'Yes, regularly', value: 'yes' }, { label: 'No, it was a one-off', value: 'no' }]" />
      </UFormField>
      <UFormField v-if="source.kind === 'side' && regular === 'no'" label="Why was it a one-off?" hint="Optional" help="LHDN may see it differently, so a short reason helps if they ask."><UInput v-model="reason" class="w-full" maxlength="500" /></UFormField>
    </template>
    <USeparator />
    <UFormField label="Name"><UInput v-model="name" class="w-full" required maxlength="120" /></UFormField>
    <UFormField label="Last day" hint="Leave empty if it continues"><UInput v-model="endDate" type="date" class="w-full" :min="source.startDate" /></UFormField>
    <div v-if="source.events.length" class="space-y-1">
      <p class="text-sm font-medium">Pay and bonuses</p>
      <div v-for="event in source.events" :key="event.id" class="flex items-center justify-between gap-2 text-sm">
        <span class="min-w-0">{{ event.kind === 'bonus' ? 'Bonus' : 'Monthly pay' }} {{ rm(event.amountSen) }}, {{ event.kind === 'bonus' ? 'on' : 'from' }} {{ day(event.date) }}</span>
        <UButton icon="i-lucide-trash-2" color="neutral" variant="ghost" :aria-label="`Remove ${event.kind === 'bonus' ? 'bonus' : 'pay change'}`" @click="act(() => send(`/api/events/${event.id}`, 'DELETE'), 'Removed')" />
      </div>
    </div>
    <div class="flex justify-between gap-2">
      <UButton label="Remove" color="error" variant="ghost" @click="remove" />
      <UButton type="submit" label="Save" :loading="busy" />
    </div>
  </form>
</template>
