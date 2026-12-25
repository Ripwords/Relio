<script setup lang="ts">
import type { DocumentItem } from '~~/server/services/documents'
import type { YearView } from '~~/server/services/year'

const { item, view, years, readingOn } = defineProps<{ item: DocumentItem, view: YearView, years: number[], readingOn: boolean }>()
const emit = defineEmits<{ close: [] }>()
const { act, busy } = useAct()
const reader = useAct()

const kind = ref(item.kind ?? undefined)
const vendor = ref(item.vendor ?? '')
const documentDate = ref(item.documentDate ?? '')
const totalSen = ref(item.totalSen)
const year = ref(item.year)
const suggestedCode = ref<string | null>(null)
const claiming = ref(false)
const claimId = ref<string>()
const sourceId = ref<string>()
watch(() => item, (now) => {
  kind.value = now.kind ?? undefined
  vendor.value = now.vendor ?? ''
  documentDate.value = now.documentDate ?? ''
  totalSen.value = now.totalSen
  year.value = now.year
})

const isImage = computed(() => item.mime.startsWith('image/'))
const file = computed(() => `/api/documents/${item.id}/file`)
const linkable = computed(() => view.claims.filter(c => !item.claims.some(l => l.id === c.id)))
const waiting = computed(() => view.claims.filter(c => c.status === 'suggested' && item.claims.some(l => l.id === c.id)))
const settled = computed(() => item.claims.filter(c => c.status === 'confirmed'))
const claimName = (id: string, code: string): string => view.claims.find(c => c.id === id)?.name ?? code
const details = () => ({ ...(year.value !== item.year ? { year: year.value } : {}), kind: kind.value ?? null, vendor: vendor.value.trim() || null, documentDate: documentDate.value || null, totalSen: totalSen.value })
const save = () => send(`/api/documents/${item.id}`, 'PATCH', details())

async function read(): Promise<void> {
  await reader.act(async () => { suggestedCode.value = (await send<{ code: string | null }>(`/api/documents/${item.id}/read`, 'POST')).code })
}
async function claimIt(): Promise<void> {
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
      <ClaimForm :person-id="view.person.id" :year="view.year" :code="suggestedCode" :amount-sen="totalSen" :document-ids="[item.id]" :children="view.children" @done="emit('close')" />
    </div>

    <template v-else>
      <UButton v-if="readingOn" label="Read the details for me" icon="i-lucide-scan-text" color="neutral" variant="outline" block :loading="reader.busy.value" @click="read" />
      <form class="space-y-4" @submit.prevent="act(save, 'Saved')">
        <UFormField label="What is it?">
          <URadioGroup v-model="kind" orientation="horizontal" :items="[{ label: 'Receipt', value: 'receipt' }, { label: 'Income', value: 'income' }, { label: 'Other', value: 'other' }]" />
        </UFormField>
        <UFormField label="From"><UInput v-model="vendor" class="w-full" maxlength="200" placeholder="Shop, clinic or employer" /></UFormField>
        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField label="Date on it"><UInput v-model="documentDate" type="date" class="w-full" /></UFormField>
          <UFormField label="Total"><MoneyInput v-model="totalSen" /></UFormField>
        </div>
        <UFormField v-if="years.length > 1" label="Tax year"><USelect v-model="year" :items="years.map(y => ({ label: String(y), value: y }))" class="w-full" /></UFormField>
        <div class="flex flex-wrap gap-2">
          <UButton v-if="kind === 'receipt' && !item.claims.length" type="button" label="Claim a relief with this" :loading="busy" @click="claimIt" />
          <UButton type="submit" label="Save" :color="kind === 'receipt' && !item.claims.length ? 'neutral' : 'primary'" :variant="kind === 'receipt' && !item.claims.length ? 'outline' : 'solid'" :loading="busy" />
        </div>
      </form>

      <section v-if="waiting.length">
        <h3 class="text-sm font-medium text-highlighted">Suggested claim</h3>
        <p class="text-sm text-muted">Check it, then confirm. It does not count until you do.</p>
        <ClaimLine v-for="claim in waiting" :key="claim.id" :claim="claim" :view="view" />
      </section>
      <section v-if="settled.length || item.sources.length" class="text-sm">
        <h3 class="font-medium text-highlighted">Used for</h3>
        <ul class="mt-1 space-y-1 text-muted"><li v-for="c in settled" :key="c.id">{{ claimName(c.id, c.code) }}</li><li v-for="s in item.sources" :key="s.id">{{ s.name }}</li></ul>
      </section>
      <div v-if="kind === 'income' && view.sources.length" class="flex items-end gap-2">
        <UFormField label="Which income is it for?" class="min-w-0 grow"><USelect v-model="sourceId" :items="view.sources.map(s => ({ label: s.name, value: s.id }))" class="w-full" placeholder="Choose" /></UFormField>
        <UButton label="Attach" color="neutral" variant="outline" :disabled="!sourceId" @click="act(() => send(`/api/documents/${item.id}/link`, 'POST', { sourceId }), 'Attached')" />
      </div>
      <div v-else-if="kind !== 'income' && linkable.length" class="flex items-end gap-2">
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
