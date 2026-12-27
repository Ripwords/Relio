<script setup lang="ts">
import type { SourceInYear } from '~~/server/services/income'
import { countsAsBusiness, sideFlags, sideWorkOf, type PaidHow } from '~~/shared/side-work'

/** An income itself, and its figures for one year: the EA form for a job, one total for anything else. */
const { source, year, eaOpen = false } = defineProps<{ source: SourceInYear, year: number, eaOpen?: boolean }>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()
const confirm = useConfirm()
const toast = useToast()

const figures = ref<EaFigures>({ ...source.figures })
const name = ref(source.name)
/** One-off work has dates only once the person gives them. Until then its payments say which years it is in. */
const undated = source.kind === 'side' && source.isRegular === false && !source.hasDates
const startDate = ref(undated ? '' : source.startDate)
const endDate = ref(undated ? '' : source.endDate ?? '')
const work = ref<PaidHow | undefined>(sideWorkOf(source) ?? undefined)
const { makeJob, busy: making } = useMakeJob()
const costsSen = computed(() => source.events.filter(e => e.kind === 'cost').reduce((n, e) => n + e.amountSen, 0))
/** Until a kind is chosen, an entry keeps counting the way it did. */
const business = computed(() => work.value ? work.value === 'business' : countsAsBusiness(source))
/** A loss that counts now and would stop counting with the kind being chosen. Its costs stay. */
const lossDropped = computed(() => countsAsBusiness(source) && !business.value && work.value !== 'job' && source.basis === 'entries' && (source.entriesSen ?? 0) < 0 ? -(source.entriesSen ?? 0) : null)
const reason = ref(source.oneOffReason ?? '')
const oneOff = computed(() => source.kind === 'side' && work.value === 'oneOff')
// The start recorded for regular work is often only the first day of a year, so it is not carried into a one-off as if it were typed.
watch(oneOff, (on) => {
  const own = on ? source.isRegular === false && source.hasDates : !undated
  startDate.value = on && !own ? '' : startDate.value || source.startDate
  endDate.value = on && !own ? '' : endDate.value || (own ? source.endDate ?? '' : '')
})
/** Years with an amount that the dates being typed leave out. They stay, and are marked. */
const leftOut = computed(() => {
  if (source.kind === 'job' || !isDay(startDate.value)) return []
  const [from, to] = [Number(startDate.value.slice(0, 4)), isDay(endDate.value) ? Number(endDate.value.slice(0, 4)) : Infinity]
  return source.years.map(y => y.year).filter(y => y < from || y > to)
})
/** The dates as they are saved. A one-off with no From goes back to following its payments. */
const dates = computed(() => {
  if (oneOff.value) return startDate.value ? { hasDates: true, startDate: startDate.value, endDate: endDate.value || null } : { hasDates: false, endDate: null }
  return { endDate: endDate.value || null, ...(startDate.value !== source.startDate ? { startDate: startDate.value } : {}) }
})

async function save(): Promise<void> {
  // The entry becomes a job as it stands. Its name and figures are changed on the job afterwards.
  if (source.kind === 'side' && work.value === 'job') {
    if (await makeJob(source)) emit('done')
    return
  }
  const ok = await act(async () => {
    await send(`/api/income/${source.id}`, 'PATCH', {
      name: name.value, ...dates.value,
      ...(source.kind === 'side' && work.value && work.value !== 'job' ? { ...sideFlags(work.value), oneOffReason: oneOff.value ? reason.value.trim() || null : null } : {}),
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
      <SideWorkChoice v-model="work" />
      <p v-if="work === 'job'" class="text-sm text-muted" aria-live="polite">Saving turns this entry into a job. Its payments are kept as pay on their dates.<template v-if="costsSen"> Its costs of {{ rm(costsSen) }} are kept but no longer count, because a job has none.</template> You can undo it straight after.</p>
      <p v-if="lossDropped !== null" class="text-sm text-muted" aria-live="polite">Costs are {{ rm(lossDropped) }} more than payments in {{ year }}. Only a loss from a business comes off other income, so this loss stops counting when you save. The costs are kept, and count again if you mark this as a business.</p>
      <UFormField v-if="oneOff" label="Why was it a one-off?" hint="Optional" help="LHDN may see it differently, so a short reason helps if they ask."><UInput v-model="reason" class="w-full" maxlength="500" /></UFormField>
    </template>
    <div v-if="work !== 'job'" class="space-y-2">
      <div class="grid gap-3 sm:grid-cols-2">
        <UFormField :label="source.kind === 'job' ? 'Started' : 'From'" :hint="oneOff ? 'Optional' : undefined"><UInput v-model="startDate" type="date" class="w-full" :required="!oneOff || !!endDate" min="1960-01-01" /></UFormField>
        <UFormField :label="source.kind === 'job' ? 'Last day' : 'To'" :hint="oneOff ? 'Optional' : undefined" :help="oneOff ? undefined : 'Leave empty if it continues.'"><UInput v-model="endDate" type="date" class="w-full" :min="startDate || undefined" /></UFormField>
      </div>
      <p v-if="oneOff" class="text-sm text-muted">It is listed in each year it was paid in. With dates, it is also listed in every year they cover. Leave To empty if it continues.</p>
      <p v-if="leftOut.length" class="text-sm text-muted" aria-live="polite">The {{ leftOut.length === 1 ? 'amount' : 'amounts' }} for {{ leftOut.join(' and ') }} {{ leftOut.length === 1 ? 'stays' : 'stay' }}, marked as outside these dates.</p>
    </div>
    <UFormField v-if="source.kind !== 'job' && work !== 'job'" :label="`Total for ${year}, after costs`" :hint="oneOff ? 'Optional' : undefined" :help="source.entriesSen !== null ? 'Only if it differs from your payments and costs. Leave it empty to use those.' : oneOff ? `Only if you would rather not list each payment. ${totalHelp(false)}` : totalHelp(business)"><MoneyInput v-model="figures.totalSen" /></UFormField>
    <EaFields v-if="source.kind === 'job'" v-model="figures" :year="year" :open="eaOpen" />
    <p v-if="clearingNote" class="text-sm text-muted" aria-live="polite">{{ clearingNote }}</p>
    <div class="flex justify-end"><UButton type="submit" :label="work === 'job' && source.kind === 'side' ? 'Turn into a job' : 'Save'" :loading="busy || making" /></div>
    <div class="border-t border-default pt-3">
      <UButton :label="source.kind === 'job' ? 'Remove this job' : 'Remove this income'" icon="i-lucide-trash-2" color="neutral" variant="ghost" class="-ml-2.5" :disabled="busy" @click="remove" />
    </div>
  </form>
</template>
