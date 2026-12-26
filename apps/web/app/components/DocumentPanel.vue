<script setup lang="ts">
import { FetchError } from 'ofetch'
import { filePremium } from '@relio/tax-rules'
import type { DocumentItem } from '~~/server/services/documents'
import type { ReadResult } from '~~/server/services/reading'
import type { YearView } from '~~/server/services/year'

const { item, view, years, readingOn } = defineProps<{ item: DocumentItem, view: YearView, years: number[], readingOn: boolean }>()
const emit = defineEmits<{ close: [], moved: [year: number] }>()
const { act, busy } = useAct()
const reader = useAct()

/** What is saved, in the shape the form edits it. */
const saved = (from: DocumentItem) => ({ kind: from.kind ?? undefined, vendor: from.vendor ?? '', documentDate: from.documentDate ?? '', totalSen: from.totalSen, year: from.year })
const form = reactive(saved(item))
const result = ref<ReadResult>()
const claiming = ref(false)
const claimId = ref<string>()
const sourceId = ref<string>()
watch(() => item, (now, before) => {
  const [next, last] = [saved(now), saved(before)]
  // A box with unsaved typing in it is left alone.
  const take = <K extends keyof typeof form>(field: K): void => { if (form[field] === last[field]) form[field] = next[field] }
  take('kind')
  take('vendor')
  take('documentDate')
  take('totalSen')
  take('year')
})

const isImage = computed(() => item.mime.startsWith('image/'))
const file = computed(() => `/api/documents/${item.id}/file`)
const linkable = computed(() => view.claims.filter(c => !item.claims.some(l => l.id === c.id)))
const waiting = computed(() => view.claims.filter(c => c.status === 'suggested' && item.claims.some(l => l.id === c.id)))
const settled = computed(() => item.claims.filter(c => c.status === 'confirmed'))
const claimName = (id: string, code: string): string => view.claims.find(c => c.id === id)?.name ?? code
/** Only what was changed is sent, so a detail that was read for you is not taken as typed. */
async function save(): Promise<void> {
  form.vendor = form.vendor.trim()
  const last = saved(item)
  const changes = {
    ...(form.kind !== last.kind ? { kind: form.kind ?? null } : {}),
    ...(form.vendor !== last.vendor ? { vendor: form.vendor || null } : {}),
    ...(form.documentDate !== last.documentDate ? { documentDate: form.documentDate || null } : {}),
    ...(form.totalSen !== last.totalSen ? { totalSen: form.totalSen } : {}),
    ...(form.year !== last.year ? { year: form.year } : {}),
  }
  if (!Object.keys(changes).length) return
  await send(`/api/documents/${item.id}`, 'PATCH', changes)
  if (changes.year) emit('moved', changes.year)
}

const askPassword = usePassword()
const toast = useToast()
/** Reading can find that it belongs to another year. The page goes there with it. */
function follow(year: number): void {
  if (year === item.year) return
  toast.add({ title: `This is from ${year}, so it is now in your ${year} records.`, color: 'info', icon: 'i-lucide-calendar', duration: 10_000 })
  emit('moved', year)
}
const readIt = async (): Promise<void> => {
  result.value = await send<ReadResult>(`/api/documents/${item.id}/read`, 'POST')
  follow(result.value.year)
}
async function read(): Promise<void> {
  let locked = false
  await reader.act(() => readIt().catch((error: unknown) => {
    if (!(error instanceof FetchError) || error.statusCode !== 423) throw error
    locked = true
  }))
  if (locked && await askPassword(async (password) => { follow((await send<{ year: number }>(`/api/documents/${item.id}/unlock`, 'POST', { password })).year) })) await reader.act(readIt)
}
/** What to know before confirming the claims this reading made. */
const checks = computed(() => {
  if (!result.value?.claimIds.length) return []
  return [...new Set(result.value.premiums.flatMap((p) => {
    const filed = filePremium(view.year, p)
    return filed.counts ? [filed.amountSen < p.amountSen ? filed.reason : null, filed.check] : []
  }))].filter(line => line !== null)
})
/** The figures kept from the last reading, so they are here whenever the document is opened. */
const payRows = computed(() => !item.pay ? [] : ([
  ['Gross pay', item.pay.grossSen], ['Tax deducted (PCB)', item.pay.pcbSen], ['EPF', item.pay.epfSen], ['SOCSO and EIS', item.pay.socsoSen],
] as const).flatMap(([name, sen]) => sen === null ? [] : [{ name, amount: rm(sen) }]))
const fields = useTemplateRef('fields')
async function claimIt(): Promise<void> {
  if (!fields.value?.reportValidity()) return
  if (await act(save)) claiming.value = true
}
async function bin(): Promise<void> {
  if (await act(() => send(`/api/documents/${item.id}`, 'DELETE'), 'Moved to the bin for 30 days')) emit('close')
}
</script>

<template>
  <div class="space-y-5">
    <UAlert v-if="item.damaged" color="error" variant="subtle" title="This file no longer matches what you added" description="Add it again from the original, or restore it from a backup." />
    <a v-if="isImage" :href="file" target="_blank" class="block"><img :src="file" :alt="item.fileName" class="max-h-80 w-full rounded-lg bg-elevated object-contain"></a>
    <UButton v-else :to="file" target="_blank" external label="Open the PDF" icon="i-lucide-external-link" color="neutral" variant="outline" block />
    <UButton v-if="item.invoiceUrl" :to="item.invoiceUrl" target="_blank" external label="Check the e-invoice with LHDN" icon="i-lucide-badge-check" color="neutral" variant="outline" block />

    <template v-if="item.binnedAt">
      <p class="text-sm text-muted">In the bin since {{ day(item.binnedAt) }}. It is deleted for good after 30 days.</p>
      <UButton label="Restore" block :loading="busy" @click="act(() => send(`/api/documents/${item.id}/restore`, 'POST'), 'Restored').then(ok => ok && emit('close'))" />
    </template>

    <div v-else-if="claiming" class="space-y-4">
      <UButton label="Back" icon="i-lucide-arrow-left" color="neutral" variant="ghost" class="-ml-2" @click="claiming = false" />
      <ClaimForm :person-id="view.person.id" :year="view.year" :code="result?.code" :amount-sen="result?.premiums.length || item.claims.length ? null : form.totalSen" :document-ids="[item.id]" :children="view.children" @done="emit('close')" />
    </div>

    <template v-else>
      <UButton v-if="readingOn" label="Read the details for me" icon="i-lucide-scan-text" color="neutral" variant="outline" block :loading="reader.busy.value" @click="read" />
      <section v-if="item.pay && payRows.length" class="text-sm" aria-live="polite">
        <h3 class="font-medium text-highlighted">{{ payWhat(item.pay, null) }}</h3>
        <p v-if="item.pay.employer && item.pay.employer !== item.vendor" class="text-muted">{{ item.pay.employer }}</p>
        <dl class="mt-1 space-y-1">
          <div v-for="line in payRows" :key="line.name" class="flex justify-between gap-3"><dt class="min-w-0 text-muted">{{ line.name }}</dt><dd class="shrink-0 tabular-nums text-highlighted">{{ line.amount }}</dd></div>
        </dl>
        <p class="mt-2 text-muted">Read from the document. Nothing is added to your income from here.</p>
      </section>
      <section v-if="result && (result.unfiled.length || checks.length)" class="space-y-2 text-sm" aria-live="polite">
        <h3 class="font-medium text-highlighted">What was found</h3>
        <p v-for="line in checks" :key="line" class="text-muted">{{ line }}</p>
        <div v-for="(line, i) in result.unfiled" :key="i">
          <p class="text-highlighted">Not counted: {{ line.label }}{{ line.amountSen === null ? '' : `, ${rm(line.amountSen)}` }}</p>
          <p class="text-muted">{{ line.reason }} {{ line.ask }}</p>
        </div>
      </section>
      <form ref="fields" class="space-y-4" @submit.prevent="act(save, 'Saved')">
        <UFormField label="What is it?">
          <URadioGroup v-model="form.kind" orientation="horizontal" :ui="{ fieldset: 'flex-wrap gap-y-2' }" :items="[{ label: 'Receipt', value: 'receipt' }, { label: 'Income', value: 'income' }, { label: 'Tax payment', value: 'tax' }, { label: 'Other', value: 'other' }]" />
        </UFormField>
        <p v-if="form.kind === 'tax'" class="text-sm text-muted">Proof of tax you paid to LHDN, such as a PCB or CP500 payment. It is kept as proof and never claimed as a relief.</p>
        <UFormField label="From"><UInput v-model="form.vendor" class="w-full" maxlength="120" placeholder="Shop, clinic or employer" /></UFormField>
        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField label="Date on it"><UInput v-model="form.documentDate" type="date" class="w-full" /></UFormField>
          <UFormField label="Total"><MoneyInput v-model="form.totalSen" /></UFormField>
        </div>
        <UFormField v-if="years.length > 1" label="Tax year"><USelect v-model="form.year" :items="years.map(y => ({ label: String(y), value: y }))" class="w-full" /></UFormField>
        <div class="flex flex-wrap gap-2">
          <UButton v-if="form.kind === 'receipt'" type="button" :label="item.claims.length ? 'Claim another relief with this' : 'Claim a relief with this'" :color="item.claims.length ? 'neutral' : 'primary'" :variant="item.claims.length ? 'outline' : 'solid'" :loading="busy" @click="claimIt" />
          <UButton type="submit" label="Save" :color="form.kind === 'receipt' && !item.claims.length ? 'neutral' : 'primary'" :variant="form.kind === 'receipt' && !item.claims.length ? 'outline' : 'solid'" :loading="busy" />
        </div>
      </form>

      <section v-if="waiting.length">
        <h3 class="text-sm font-medium text-highlighted">{{ waiting.length > 1 ? 'Suggested claims' : 'Suggested claim' }}</h3>
        <p class="text-sm text-muted">{{ waiting.length > 1 ? 'Check them, then confirm. They do not count' : 'Check it, then confirm. It does not count' }} until you do.</p>
        <ClaimLine v-for="claim in waiting" :key="claim.id" :claim="claim" :view="view" />
      </section>
      <section v-if="settled.length || item.sources.length" class="text-sm">
        <h3 class="font-medium text-highlighted">Used for</h3>
        <ul class="mt-1 space-y-1 text-muted"><li v-for="c in settled" :key="c.id">{{ claimName(c.id, c.code) }}</li><li v-for="s in item.sources" :key="s.id">{{ s.name }}</li></ul>
      </section>
      <div v-if="form.kind === 'income' && view.sources.length" class="flex items-end gap-2">
        <UFormField label="Which income is it for?" class="min-w-0 grow"><USelect v-model="sourceId" :items="view.sources.map(s => ({ label: s.name, value: s.id }))" class="w-full" placeholder="Choose" /></UFormField>
        <UButton label="Attach" color="neutral" variant="outline" :disabled="!sourceId" @click="act(() => send(`/api/documents/${item.id}/link`, 'POST', { sourceId }), 'Attached')" />
      </div>
      <div v-else-if="form.kind !== 'income' && form.kind !== 'tax' && linkable.length" class="flex items-end gap-2">
        <UFormField label="Attach to a claim you already have" class="min-w-0 grow"><USelect v-model="claimId" :items="linkable.map(c => ({ label: `${c.name}, ${rm(c.amountSen)}`, value: c.id }))" class="w-full" placeholder="Choose" /></UFormField>
        <UButton label="Attach" color="neutral" variant="outline" :disabled="!claimId" @click="act(() => send(`/api/documents/${item.id}/link`, 'POST', { claimId }), 'Attached')" />
      </div>
      <USeparator />
      <div class="flex flex-wrap justify-between gap-2">
        <UButton :to="`${file}?download=1`" external label="Download original" icon="i-lucide-download" color="neutral" variant="ghost" />
        <UButton label="Move to bin" icon="i-lucide-trash-2" color="error" variant="ghost" @click="bin" />
      </div>
    </template>
  </div>
</template>
