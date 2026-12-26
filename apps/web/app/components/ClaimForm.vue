<script setup lang="ts">
import type { Claimant } from '@relio/tax-rules'
import type { JudgedClaim } from '~~/server/services/year'

const { personId, year, claim, code, amountSen, forWhom, forChildId, documentIds, children = [], quiet = false, openDocument } = defineProps<{
  personId: string
  year: number
  /** Set when changing a claim, not adding one. */
  claim?: JudgedClaim
  code?: string | null
  amountSen?: number | null
  /** Who a new claim starts as being for, when the relief asks. The person can still change it. */
  forWhom?: Claimant | null
  forChildId?: string | null
  documentIds?: string[]
  children?: { id: string, name: string }[]
  /** Something above this form is the main thing to do, so its button stands back. */
  quiet?: boolean
  /** The document this form is shown in, when it is. The notice about a copy is already on it, so it is not linked to again. */
  openDocument?: string
}>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()
const { data: choices } = await useFetch('/api/reliefs', { query: { year }, key: `reliefs:${year}` })

const suggested = claim?.status === 'suggested'
/** The document that may be kept twice. Until the person has said which copy to keep, the claim can be changed and saved, and is not confirmed. */
const twice = computed(() => suggested && claim && confirmStep(claim) === 'check' ? claim.keptTwice : null)
const confirms = computed(() => suggested && !twice.value)
const picked = ref<string | undefined>(claim?.code ?? code ?? undefined)
const amount = ref<number | null>(claim?.amountSen ?? amountSen ?? null)
const claimant = ref<Claimant | undefined>(claim?.claimant ?? forWhom ?? undefined)
const childId = ref<string | undefined>(claim?.childId ?? forChildId ?? undefined)
const note = ref(claim?.note ?? '')

/** Reliefs for parents say so, and searching also looks at what each one covers. */
const items = computed(() => (choices.value ?? []).map((c) => {
  const parents = !!c.claimants?.length && c.claimants.every(who => who === 'parent' || who === 'grandparent') && !/parent/i.test(c.name)
  return { label: parents ? `${c.name} (parents)` : c.name, value: c.code, covers: `${c.covers ?? ''} ${c.notes ?? ''}` }
}))
const choice = computed(() => choices.value?.find(c => c.code === picked.value))
const who = computed(() => (choice.value?.claimants?.length ?? 0) > 1 ? claimantItems(choice.value?.claimants ?? []) : [])
const forChild = computed(() => claimant.value === 'child' || (choice.value?.claimants?.length === 1 && choice.value.claimants[0] === 'child'))
// A saved answer the relief does not cover cannot be seen here, so it is asked for again.
if (claimant.value && choice.value?.claimants && !choice.value.claimants.includes(claimant.value)) claimant.value = undefined
watch(picked, () => { if (!who.value.some(w => w.value === claimant.value)) claimant.value = undefined })

async function save(): Promise<void> {
  const only = choice.value?.claimants?.length === 1 ? choice.value.claimants[0] : undefined
  const child = forChild.value ? childId.value ?? (children.length === 1 ? children[0]?.id : undefined) : undefined
  const body = { code: picked.value, amountSen: amount.value, claimant: claimant.value ?? only ?? (who.value.length ? null : 'self'), childId: child ?? null, note: note.value.trim() || null }
  const saved = await act(async () => {
    if (!claim) return send('/api/claims', 'POST', { ...body, personId, year, documentIds })
    await send(`/api/claims/${claim.id}`, 'PATCH', body)
    if (confirms.value) await send(`/api/claims/${claim.id}/confirm`, 'POST')
  }, confirms.value ? 'Confirmed' : claim ? 'Saved' : 'Added')
  if (saved) emit('done')
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="save">
    <section v-if="twice" class="space-y-3 rounded-lg border border-warning/25 bg-warning/10 p-3" aria-label="Possible duplicate">
      <p class="text-sm text-default">This document may be kept twice. If both copies are confirmed, one bill counts twice. {{ twice === openDocument ? 'Say which copy to keep in the notice on this document, then confirm.' : 'Open it and say which copy to keep, then confirm.' }} You can still change this claim and save it.</p>
      <UButton v-if="twice !== openDocument" :to="{ path: '/records', query: { document: twice } }" label="Open the document" icon="i-lucide-copy" color="neutral" variant="outline" block />
    </section>
    <UFormField label="What was it for?" :help="choice?.covers ?? undefined">
      <USelectMenu v-model="picked" :items="items" value-key="value" :filter-fields="['label', 'covers']" class="w-full" placeholder="Choose a relief" :search-input="{ placeholder: 'Search' }" />
    </UFormField>
    <UFormField label="Amount"><MoneyInput v-model="amount" /></UFormField>
    <UFormField v-if="who.length" label="Who was it for?"><URadioGroup v-model="claimant" :items="who" /></UFormField>
    <UFormField v-if="forChild && children.length > 1" label="Which child?">
      <USelect v-model="childId" :items="children.map(c => ({ label: c.name, value: c.id }))" class="w-full" placeholder="Choose" />
    </UFormField>
    <UFormField label="Note" hint="Optional"><UInput v-model="note" class="w-full" maxlength="500" /></UFormField>
    <p v-if="choice?.notes" class="text-sm text-muted">{{ choice.notes }}</p>
    <UButton type="submit" :label="confirms ? 'Confirm' : claim ? 'Save' : 'Add claim'" :color="quiet || twice ? 'neutral' : 'primary'" :variant="quiet || twice ? 'outline' : 'solid'" block :loading="busy" :disabled="!picked || !amount || (who.length > 0 && !claimant)" />
  </form>
</template>
