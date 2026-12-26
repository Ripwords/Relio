<script setup lang="ts">
import { FetchError } from 'ofetch'
import { filePremium, type Claimant } from '@relio/tax-rules'
import type { DocumentItem, TakenClaim } from '~~/server/services/documents'
import type { ReadResult } from '~~/server/services/reading'
import type { NamedHabit } from '~~/server/services/repeat-bills'
import type { YearView } from '~~/server/services/year'

const { item, view, years, readingOn, copies = [], habit = null } = defineProps<{
  item: DocumentItem, view: YearView, years: number[], readingOn: boolean
  /** The documents that look like this same bill kept twice, listed or not: one can be filed under another year. */
  copies?: DocumentItem[]
  /** What the other bills from this issuer are claimed under, while this one waits for a relief. */
  habit?: NamedHabit | null
}>()
const emit = defineEmits<{ close: [], moved: [year: number], open: [id: string] }>()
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
/** What the claim form starts with: what a reading found, or else what this issuer's other bills are under. */
const start = computed<{ code?: string | null, claimant?: Claimant | null, childId?: string | null }>(() => result.value?.code || !habit ? { code: result.value?.code } : habit)
const fields = useTemplateRef('fields')
async function claimIt(): Promise<void> {
  if (!fields.value?.reportValidity()) return
  if (await act(save)) claiming.value = true
}
async function bin(): Promise<void> {
  if (await act(() => send(`/api/documents/${item.id}`, 'DELETE'), 'Moved to the bin for 30 days')) emit('close')
}

/** One possible duplicate is settled at a time. The next one shows once this is. */
const copy = computed(() => copies[0])
const choice = computed(() => copy.value && duplicateChoice(item, copy.value))
/**
 * What was just done about a possible duplicate, with a way back. It is said here while the panel stays open:
 * an open panel hides the rest of the page, toasts included, from the keyboard and from screen readers.
 */
const last = ref<{ title: string, description: string | undefined, undo: () => Promise<unknown> }>()
async function undoLast(): Promise<void> {
  if (last.value && await act(last.value.undo, 'Put back as it was')) last.value = undefined
}
/** Says what was done, with a way back: in the panel, or in a toast when the panel is closing and the page is back in reach. */
function done(title: string, description: string | undefined, undo: () => Promise<unknown>, closing = false): void {
  if (!closing) {
    last.value = { title, description, undo }
    return
  }
  const id = `duplicate-${item.id}-${Date.now()}`
  toast.add({ id, title, description, color: 'success', icon: 'i-lucide-check', duration: 10_000, actions: [{
    label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const,
    onClick: () => { toast.remove(id); void act(undo, 'Put back as it was') },
  }] })
}
/** Moves one copy to the bin because the other is kept. Its suggested claims go with it, and come back with Undo. */
async function settle(binned: DocumentItem, kept: DocumentItem): Promise<boolean> {
  let taken: TakenClaim[] = []
  const ok = await act(async () => { taken = (await send<{ claims: TakenClaim[] }>(`/api/documents/${binned.id}/duplicate`, 'POST', { keptId: kept.id })).claims })
  if (!ok) return false
  done(
    binned.id === item.id ? 'This copy moved to the bin' : 'The other copy moved to the bin',
    [taken.length ? `${taken.length > 1 ? 'Its suggested claims' : 'Its suggested claim'} went with it.` : '', 'It is deleted for good after 30 days.'].filter(Boolean).join(' '),
    () => send(`/api/documents/${binned.id}/duplicate-undo`, 'POST', { claims: taken }),
    binned.id === item.id,
  )
  return true
}
const keepThis = (other: DocumentItem) => settle(other, item)
async function binThis(other: DocumentItem): Promise<void> {
  if (await settle(item, other)) emit('close')
}
async function different(other: DocumentItem): Promise<void> {
  const say = (yes: boolean) => send(`/api/documents/${item.id}/distinct`, 'PUT', { otherId: other.id, different: yes })
  if (await act(() => say(true))) done('Both kept', 'They will not be asked about again.', () => say(false))
}
</script>

<template>
  <div class="space-y-5">
    <section v-if="last && !item.binnedAt" class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/25 bg-success/10 p-4 text-sm" aria-label="What was just done">
      <div role="status" class="min-w-0">
        <p class="flex items-center gap-2 text-base font-medium text-highlighted"><UIcon name="i-lucide-check" class="size-5 shrink-0 text-success" />{{ last.title }}</p>
        <p v-if="last.description" class="text-muted">{{ last.description }}</p>
      </div>
      <UButton label="Undo" color="neutral" variant="outline" :loading="busy" @click="undoLast" />
    </section>
    <section v-if="copy && choice && !item.binnedAt && !claiming" class="space-y-3 rounded-lg border border-warning/25 bg-warning/10 p-4 text-sm" aria-label="Possible duplicate">
      <h3 class="flex items-center gap-2 text-base font-medium text-highlighted"><UIcon name="i-lucide-copy" class="size-5 shrink-0 text-warning" />This may be kept twice</h3>
      <div class="min-w-0">
        <p class="text-muted">It looks like the same {{ item.kind === 'income' ? 'pay document' : 'bill' }} as:</p>
        <button type="button" class="min-h-10 text-left font-medium text-highlighted underline decoration-muted underline-offset-4 [overflow-wrap:anywhere] hover:decoration-inherit" @click="emit('open', copy.id)">{{ copyLine(copy).name }}</button>
        <p class="text-muted">{{ copyLine(copy, item.year).how }}. Press it to compare.</p>
      </div>
      <p v-if="choice.action === 'binThis'" class="text-default">The other copy is already used for {{ choice.otherUsedFor }}, so it stays.</p>
      <p v-else-if="choice.action === 'none'" class="text-default">Both are claimed: this one for {{ choice.usedFor }}, the other for {{ choice.otherUsedFor }}. Counting one bill twice claims too much. Open each and remove the claim that should not be there.</p>
      <p v-else class="text-muted">Keeping this one moves the other copy to the bin, with any claim that was only suggested for it.</p>
      <div class="flex flex-wrap gap-2">
        <UButton v-if="choice.action === 'keepThis'" label="Keep this one" :loading="busy" @click="keepThis(copy)" />
        <UButton v-else-if="choice.action === 'binThis'" label="Move this one to the bin" :loading="busy" @click="binThis(copy)" />
        <UButton label="They are different" color="neutral" variant="outline" :loading="busy" @click="different(copy)" />
      </div>
      <p v-if="copies.length > 1" class="text-muted">{{ plural(copies.length - 1, 'more possible copy', 'more possible copies') }} after this one.</p>
    </section>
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
      <ClaimForm :person-id="view.person.id" :year="view.year" :code="start.code" :for-whom="start.claimant" :for-child-id="start.childId" :amount-sen="result?.premiums.length || item.claims.length ? null : form.totalSen" :document-ids="[item.id]" :children="view.children" @done="emit('close')" />
    </div>

    <template v-else>
      <UButton v-if="readingOn" label="Read the details for me" icon="i-lucide-scan-text" color="neutral" variant="outline" block :loading="reader.busy.value" @click="read" />
      <section v-if="item.pay && payRows.length" class="text-sm" aria-live="polite">
        <h3 class="font-medium text-highlighted">{{ payWhat(item.pay, null) }}</h3>
        <p v-if="item.pay.employer && item.pay.employer !== item.vendor" class="text-muted">{{ item.pay.employer }}</p>
        <dl class="mt-1 space-y-1">
          <div v-for="line in payRows" :key="line.name" class="flex justify-between gap-3"><dt class="min-w-0 text-muted">{{ line.name }}</dt><dd class="shrink-0 tabular-nums text-highlighted">{{ line.amount }}</dd></div>
        </dl>
        <p class="mt-2 text-muted">Read from the document. {{ item.pay.form === 'payslip' ? 'Nothing counts until you use the payslip totals on the Income page.' : 'Nothing is added to your income from here.' }}</p>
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
        <p v-if="habit && form.kind === 'receipt' && item.issuer" class="text-sm text-muted">Your other {{ item.issuer.name }} bills are under {{ habit.name }}. The button below starts with that relief.</p>
        <div class="flex flex-wrap gap-2">
          <UButton v-if="form.kind === 'receipt'" type="button" :label="item.claims.length ? 'Claim another relief with this' : 'Claim a relief with this'" :color="item.claims.length ? 'neutral' : 'primary'" :variant="item.claims.length ? 'outline' : 'solid'" :loading="busy" @click="claimIt" />
          <UButton type="submit" label="Save" :color="form.kind === 'receipt' && !item.claims.length ? 'neutral' : 'primary'" :variant="form.kind === 'receipt' && !item.claims.length ? 'outline' : 'solid'" :loading="busy" />
        </div>
      </form>

      <section v-if="waiting.length">
        <h3 class="text-sm font-medium text-highlighted">{{ waiting.length > 1 ? 'Suggested claims' : 'Suggested claim' }}</h3>
        <p class="text-sm text-muted">{{ waiting.length > 1 ? 'Check them, then confirm. They do not count' : 'Check it, then confirm. It does not count' }} until you do.</p>
        <ClaimLine v-for="claim in waiting" :key="claim.id" :claim="claim" :view="view" :open-document="item.id" />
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
