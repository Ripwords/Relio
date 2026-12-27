<script setup lang="ts">
import type { SourceInYear } from '~~/server/services/income'
import { payPeriods } from '~~/shared/pay'
import { countsAsBusiness } from '~~/shared/side-work'

/** One line of an income: monthly pay, a bonus, a payment or a cost. */
const { source, kind, entry, year } = defineProps<{
  source: SourceInYear
  kind: SourceInYear['events'][number]['kind']
  /** Set when changing a line, not adding one. */
  entry?: { id: string, date: string, amountSen: number, label: string | null }
  year: number
}>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()
const confirm = useConfirm()
const toast = useToast()

/** The first pay runs from the day the job started, so only its amount is asked. */
const firstPay = kind === 'rate' && (entry ? source.pay[0]?.id === entry.id : !source.pay.length)
const date = ref(entry?.date ?? (firstPay ? source.startDate : ''))
const sen = ref(entry?.amountSen ?? null)
/** A one-off job paid in parts: each payment is the next phase unless the person names it. */
const phases = source.kind === 'side' && source.isRegular === false && kind === 'paid'
let phase = source.paidCount + 1
const label = ref(entry ? entry.label ?? '' : phases ? `Phase ${phase}` : '')
const isEntry = kind === 'paid' || kind === 'cost'
const business = countsAsBusiness(source)

const dateLabel = { rate: 'New pay from', bonus: 'Paid on', paid: 'Date', cost: 'Date' }[kind]
const amountLabel = { rate: 'Monthly pay before deductions', bonus: 'Amount before deductions', paid: 'Amount', cost: 'Amount' }[kind]
const help = { rate: 'The first day of the new pay.', bonus: 'It counts in the year it is paid.', paid: paidDateHelp(business), cost: costDateHelp }[kind]
const period = computed(() => {
  if (kind !== 'rate' || !isDay(date.value)) return null
  const lines = [...source.pay.filter(p => p.id !== entry?.id && p.from !== date.value), { id: 'this', from: date.value }]
  const own = payPeriods(lines, source.startDate, source.endDate).find(p => p.line.id === 'this')
  return own ? periodText(own.from, own.to, year) : null
})
/** The pay line that already starts on this date: adding another there takes its place. */
const replaces = computed(() => kind === 'rate' && !entry ? source.pay.find(p => p.from === date.value) : undefined)
const countsIn = computed(() => kind !== 'rate' && isDay(date.value) && !date.value.startsWith(`${year}-`) ? date.value.slice(0, 4) : null)

async function save(another = false): Promise<void> {
  const body = { date: date.value, amountSen: sen.value, ...(isEntry ? { label: label.value.trim() || null } : {}) }
  const ok = await act(
    () => entry ? send(`/api/events/${entry.id}`, 'PATCH', body) : send(`/api/income/${source.id}/events`, 'POST', { kind, ...body }),
    countsIn.value ? `Saved in ${countsIn.value}` : 'Saved',
  )
  if (!ok) return
  if (!another) return emit('done')
  date.value = ''
  sen.value = null
  label.value = phases ? `Phase ${++phase}` : ''
}
// Not a second submit button: Enter would press whichever comes first.
const form = useTemplateRef('form')
function saveAndAdd(): void { if (form.value?.reportValidity()) void save(true) }
async function remove(): Promise<void> {
  if (!entry) return
  const what = { rate: 'monthly pay', bonus: 'bonus', paid: 'payment', cost: 'cost' }[kind]
  if (!await confirm(`Remove this ${what}?`, `${rm(entry.amountSen)}, ${kind === 'rate' ? 'from ' : ''}${day(entry.date)}.`, 'Remove')) return
  if (!await act(() => send(`/api/events/${entry.id}`, 'DELETE'))) return
  const [id, back] = [`entry-removed-${entry.id}`, { kind, date: entry.date, amountSen: entry.amountSen, ...(isEntry ? { label: entry.label } : {}) }]
  toast.add({ id, title: `${what[0]?.toUpperCase()}${what.slice(1)} removed`, description: endSentence(`${rm(entry.amountSen)}, ${kind === 'rate' ? 'from ' : ''}${day(entry.date)}, for ${source.name}`), color: 'success', icon: 'i-lucide-check', duration: 10_000, actions: [{
    label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const,
    onClick: () => { toast.remove(id); void act(() => send(`/api/income/${source.id}/events`, 'POST', back), 'Put back as it was') },
  }] })
  emit('done')
}
</script>

<template>
  <form ref="form" class="space-y-4" @submit.prevent="save()">
    <UFormField v-if="!firstPay" :label="dateLabel" :help="help">
      <UInput v-model="date" type="date" class="w-full" required :min="source.kind === 'job' ? source.startDate : '1960-01-01'" :max="kind === 'rate' ? source.endDate ?? undefined : undefined" autofocus />
    </UFormField>
    <UFormField :label="amountLabel"><MoneyInput v-model="sen" required :autofocus="firstPay" /></UFormField>
    <UFormField v-if="isEntry" label="What was it for?" hint="Optional"><UInput v-model="label" class="w-full" maxlength="120" /></UFormField>
    <p v-if="period" class="text-sm text-muted" aria-live="polite"><span v-if="sen !== null">{{ rm(sen) }} a month, </span>{{ period }}</p>
    <p v-if="replaces" class="text-sm text-muted" aria-live="polite">You already have {{ rm(replaces.monthlySen) }} a month from {{ day(replaces.from) }}. Saving replaces it with this amount.</p>
    <p v-if="countsIn" class="text-sm text-muted" aria-live="polite">This counts in {{ countsIn }}, not {{ year }}.</p>
    <div class="flex flex-wrap justify-end gap-2">
      <UButton v-if="entry" label="Remove" color="neutral" variant="ghost" class="mr-auto" @click="remove" />
      <UButton v-if="isEntry && !entry" label="Save and add another" color="neutral" variant="outline" :disabled="busy" @click="saveAndAdd" />
      <UButton type="submit" label="Save" :loading="busy" />
    </div>
  </form>
</template>
