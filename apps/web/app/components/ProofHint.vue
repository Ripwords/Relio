<script setup lang="ts">
import type { DocumentItem } from '~~/server/services/documents'
import type { FigureProof, ProofDocument, TakenProof } from '~~/server/services/proof'

/**
 * What a figure's row says about its proof beyond the document icon: a link the matching made, said once with Undo, or the document
 * that may be its proof, linked with one press. It also holds the picker that attaches any document from Records.
 */
const { proof, target, what, personId, year, kind } = defineProps<{
  proof: FigureProof
  target: { eventId: string } | { claimId: string }
  /** The figure in words, for the picker and for screen readers: "Freelance invoice 000004, RM 6,120.00". */
  what: string
  personId: string, year: number
  /** A cost and a claim are proved by receipts, a payment by an invoice or a statement. */
  kind: 'paid' | 'cost' | 'claim'
}>()
const { act, busy } = useAct()
const toast = useToast()
const firstSight = useFirstSight()
const figureId = computed(() => 'eventId' in target ? target.eventId : target.claimId)
/** A link the matching made, the first time it is seen here. */
const fresh = computed(() => proof.documents.find(d => d.auto && firstSight(`${figureId.value} ${d.id}`)) ?? null)
const offered = computed(() => proof.documents.length ? null : proof.possible[0] ?? null)

const link = (id: string) => act(() => send(`/api/documents/${id}/link`, 'POST', target), 'Linked')
/** Takes a document off this figure. It is not linked or offered again, unless the person puts it back. */
async function takeOff(d: ProofDocument): Promise<void> {
  let taken: TakenProof | undefined
  if (!await act(async () => { taken = await send<TakenProof>(`/api/documents/${d.id}/unlink`, 'POST', target) }) || !taken) return
  const id = `unlink-${d.id}-${Date.now()}`
  toast.add({ id, title: 'Document taken off', description: 'It will not be linked to this again.', color: 'success', icon: 'i-lucide-check', duration: 10_000, actions: [{
    label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const,
    onClick: () => { toast.remove(id); void act(() => send(`/api/documents/${d.id}/unlink-undo`, 'POST', { ...taken }), 'Put back as it was') },
  }] })
}

/** The picker, which the row's Attach button opens too. */
const picking = defineModel<boolean>('open', { default: false })
const search = ref('')
const records = ref<DocumentItem[] | null>(null)
watch(picking, async (open) => {
  if (!open) return
  search.value = ''
  records.value = await $fetch<DocumentItem[]>('/api/documents', { query: { person: personId, year } }).catch(() => [])
})
/** What can be its proof, the likely ones first: never a notice of money received, which becomes a payment of its own, or proof of tax paid. */
const choices = computed(() => {
  const linked = new Set(proof.documents.map(d => d.id))
  const likely = proof.possible.map(d => d.id)
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
  // A payslip or EA form proves a job's pay, never one payment.
  const fits = (records.value ?? []).filter(d => !d.damaged && !d.binnedAt && !linked.has(d.id) && d.kind !== 'transfer' && d.kind !== 'tax' && !d.pay
    && (kind === 'paid' ? d.kind !== 'receipt' : d.kind !== 'income'))
    .map(d => ({
      id: d.id, title: d.vendor ?? d.issuer?.name ?? d.fileName, detail: [d.documentDate ? day(d.documentDate) : 'No date', d.totalSen === null ? 'No amount' : rm(d.totalSen)].join(' · '), file: d.fileName,
      note: likely.includes(d.id) ? 'Same amount' : d.claims.length || d.supports.length ? 'Already used' : '',
    }))
    .filter(d => words.every(w => `${d.title} ${d.detail} ${d.file}`.toLowerCase().includes(w)))
  // The likely ones first, then what is proof for nothing yet.
  const order = (note: string): number => note === 'Same amount' ? 0 : note ? 2 : 1
  return [...fits].sort((a, b) => order(a.note) - order(b.note))
})
async function attach(id: string): Promise<void> {
  if (await link(id)) picking.value = false
}
</script>

<template>
  <div v-if="fresh || offered || picking" class="text-sm text-muted" :class="fresh || offered ? '' : 'hidden'">
    <p v-if="fresh" class="flex flex-wrap items-center gap-x-2">
      <span class="min-w-0">Linked to its document automatically</span>
      <UButton label="Undo" color="neutral" variant="link" class="px-0" :loading="busy" :aria-label="`Undo linking ${proofName(fresh)} to ${what}`" @click="takeOff(fresh)" />
    </p>
    <p v-else-if="offered" class="flex flex-wrap items-center gap-x-3">
      <span class="min-w-0 wrap-anywhere">Possible proof: <NuxtLink :to="{ path: '/records', query: { document: offered.id } }" class="text-default underline decoration-muted underline-offset-4 hover:decoration-inherit">{{ proofName(offered) }}</NuxtLink></span>
      <UButton label="Link" color="neutral" variant="link" class="px-0 font-medium" :loading="busy" :aria-label="`Link ${proofName(offered)} to ${what}`" @click="link(offered.id)" />
      <UButton v-if="proof.possible.length > 1" label="Choose another" color="neutral" variant="link" class="px-0" @click="picking = true" />
    </p>
    <UModal v-model:open="picking" title="Attach a document" :description="what">
      <template #body>
        <div class="space-y-3">
          <UInput v-if="(records?.length ?? 0) > 8" v-model="search" icon="i-lucide-search" placeholder="Search by name, date or amount" class="w-full" autofocus />
          <p v-if="records === null" class="text-sm text-muted">Looking in Records…</p>
          <ul v-else-if="choices.length" class="max-h-96 divide-y divide-default overflow-y-auto border-y border-default">
            <li v-for="d in choices" :key="d.id">
              <button type="button" class="flex min-h-14 w-full items-center gap-3 py-2 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary" :disabled="busy" @click="attach(d.id)">
                <span class="min-w-0 grow">
                  <span class="block font-medium text-highlighted wrap-anywhere">{{ d.title }}</span>
                  <span class="block text-sm text-muted wrap-anywhere">{{ d.detail }}<template v-if="d.file !== d.title"> · {{ d.file }}</template></span>
                </span>
                <span v-if="d.note" class="shrink-0 text-sm" :class="d.note === 'Same amount' ? 'text-default' : 'text-muted'">{{ d.note }}</span>
              </button>
            </li>
          </ul>
          <p v-else class="text-sm text-default">{{ search ? 'Nothing in Records matches that.' : `Nothing in your ${year} records can be attached to this yet.` }}</p>
          <UButton :to="'claimId' in target ? { path: '/add', query: { claim: target.claimId } } : '/add'" label="Add a new document" icon="i-lucide-camera" color="neutral" variant="outline" block />
        </div>
      </template>
    </UModal>
  </div>
</template>
