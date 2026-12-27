<script setup lang="ts">
import type { SourceInYear } from '~~/server/services/income'
import type { Accepted, Choice } from '~~/server/services/transfers'
import { countOf, sumOf, UNKNOWN_PAYER, type TransferGroup, type TransferItem } from '~~/shared/transfers'

const { group, personId, sources, lead = false } = defineProps<{
  group: TransferGroup, personId: string, sources: readonly Pick<SourceInYear, 'id' | 'kind' | 'name'>[]
  /** The first group that waits: its button is the one thing to press on the page. */
  lead?: boolean
}>()
const { act, busy } = useAct()
const toast = useToast()
const payer = computed(() => group.payer ?? UNKNOWN_PAYER)
const done = computed(() => group.transfers.filter(t => t.what !== null))
/** Only the first payer that waits shows its question. The rest are one line each until pressed, so the page is not the same question six times. */
const shut = ref(!lead)
watch(() => lead, (now) => { if (now) shut.value = false })
const folded = computed(() => shut.value && group.waiting.length > 0)
const worth = computed(() => sumOf(group.waiting) ? rm(sumOf(group.waiting)) : 'Amount not read')

/** The answer being given now. With one remembered, it is used as it is until the person asks to change it. */
const typed = ref<Choice | null>(null)
const changing = ref(false)
const asking = computed(() => !group.answer || changing.value || (group.answer.what === 'job' && !group.answer.sourceId))
const choice = computed((): Choice | null => asking.value ? typed.value : group.answer && { what: group.answer.what, sourceId: group.answer.sourceId, name: group.answer.sourceName, isRegular: group.answer.isRegular })

const unticked = ref(new Set<string>())
const ticked = computed(() => group.waiting.filter(t => !unticked.value.has(t.documentId)))
function tick(id: string, on: boolean): void {
  const next = new Set(unticked.value)
  if (on) next.delete(id)
  else next.add(id)
  unticked.value = next
}
const FEW = 4
const all = ref(false)
const folds = computed(() => group.waiting.length > FEW + 2)
const shown = computed(() => folds.value && !all.value ? group.waiting.slice(0, FEW) : group.waiting)
const sortedOpen = ref(false)
const opened = ref<TransferItem>()
const panel = ref(false)
function open(t: TransferItem): void {
  opened.value = t
  panel.value = true
}

async function accept(): Promise<void> {
  const said = choice.value
  const chosen = ticked.value
  if (!said || !chosen.length) return
  const documentIds = chosen.map(t => t.documentId)
  let result: Accepted | undefined
  const ok = await act(async () => {
    // Said once for the payer, so their next transfers come suggested the same way. A payer that could not be read has nobody to remember it for.
    if (group.key && asking.value) await send('/api/transfers/payer', 'PUT', { personId, payerKey: group.key, payerName: payer.value, choice: said })
    result = await send<Accepted>('/api/transfers/accept', 'POST', { personId, documentIds, ...(group.key ? {} : { choice: said }) })
  })
  if (!ok || !result) return
  changing.value = false
  const { title, description } = acceptedWords(result, chosen, sources, said.name ?? group.answer?.sourceName ?? null)
  const [back, made, id] = [result.accepted.map(a => a.documentId), result.made, `transfers-${group.key}-${Date.now()}`]
  toast.add({ id, title, description, color: back.length ? 'success' : 'warning', icon: back.length ? 'i-lucide-check' : 'i-lucide-circle-alert', duration: 12_000, actions: back.length
    ? [{ label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const, onClick: () => { toast.remove(id); void act(() => send('/api/transfers/undo', 'POST', { personId, documentIds: back, made }), 'Waiting again') } }]
    : [] })
}
</script>

<template>
  <section class="space-y-3 rounded-xl border border-default p-4" :aria-label="`Money received from ${payer}`">
    <component :is="group.waiting.length ? 'button' : 'header'" :type="group.waiting.length ? 'button' : undefined" class="value-row w-full text-left" :class="group.waiting.length ? 'with-action rounded-lg outline-primary focus-visible:outline-2 focus-visible:outline-offset-4' : ''" :aria-expanded="group.waiting.length ? !folded : undefined" @click="shut = !shut">
      <span class="block min-w-0 wrap-anywhere">
        <span class="block font-medium text-highlighted" role="heading" aria-level="3">{{ payer }}</span>
        <span class="block text-sm text-muted">{{ group.waiting.length ? `${countOf(group.waiting.length)} to sort${group.answer && folded ? ' · suggested, same payer as before' : ''}` : `${countOf(group.transfers.length)}, all sorted` }}</span>
      </span>
      <span v-if="group.waiting.length" class="money font-medium text-highlighted">{{ worth }}</span>
      <UIcon v-if="group.waiting.length" :name="folded ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'" class="size-4 text-dimmed" />
    </component>

    <template v-if="group.waiting.length && !folded">
      <div v-if="!asking && group.answer" class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-elevated p-3">
        <p class="min-w-0 text-sm text-default"><span class="font-medium text-highlighted">Suggested · same payer as before.</span> {{ answerWords(group.answer, sources) }}. Nothing is added until you press.</p>
        <UButton label="Change" color="neutral" variant="link" class="px-0" @click="changing = true" />
      </div>
      <TransferChoice v-else :key="`${group.key}-${changing}`" v-model="typed" :payer="group.payer" :sources="sources" :start="group.answer" />
      <p v-if="!group.key" class="text-sm text-muted">Who paid could not be read, so this is asked each time. Open a transfer to type the payer in.</p>

      <ul class="divide-y divide-default border-y border-default">
        <li v-for="t in shown" :key="t.documentId" class="flex items-center gap-1">
          <label class="flex size-11 shrink-0 cursor-pointer items-center justify-center"><UCheckbox size="xl" :model-value="!unticked.has(t.documentId)" :disabled="busy" :aria-label="`Include ${transferDay(t)}, ${t.amountSen ? rm(t.amountSen) : 'amount not read'}`" @update:model-value="on => tick(t.documentId, on === true)" /></label>
          <button type="button" class="value-row with-action min-h-14 grow rounded-lg px-2 py-2 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary" @click="open(t)">
            <span class="min-w-0" :class="{ 'opacity-60': unticked.has(t.documentId) }"><span class="block text-highlighted">{{ transferDay(t) }}</span><span v-if="transferDetail(t)" class="block text-sm wrap-anywhere text-muted">{{ transferDetail(t) }}</span></span>
            <span class="money" :class="{ 'opacity-60': unticked.has(t.documentId) }">{{ t.amountSen ? rm(t.amountSen) : '' }}</span>
            <UIcon name="i-lucide-chevron-right" class="size-4 text-dimmed" /><span class="sr-only">Open this transfer</span>
          </button>
        </li>
      </ul>
      <UButton v-if="folds" :label="all ? 'Show fewer' : `Show ${group.waiting.length - FEW} more`" color="neutral" variant="ghost" :trailing-icon="all ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" @click="all = !all" />
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <UButton :label="acceptLabel(choice, ticked)" :variant="lead ? 'solid' : 'soft'" size="lg" :loading="busy" :disabled="!choice || !ticked.length" @click="accept" />
        <p v-if="!choice" class="min-w-0 text-sm text-muted">Choose what it is first.</p>
        <p v-else-if="ticked.length < group.waiting.length" class="min-w-0 text-sm text-muted">{{ group.waiting.length - ticked.length }} unticked {{ group.waiting.length - ticked.length === 1 ? 'stays' : 'stay' }} waiting.</p>
      </div>
    </template>

    <div v-if="done.length && !folded">
      <button type="button" class="value-row with-action min-h-11 w-full py-2 text-left" :aria-expanded="sortedOpen" @click="sortedOpen = !sortedOpen">
        <span class="min-w-0 text-sm text-muted">Sorted: {{ sortedWords(group) }}</span>
        <span class="money text-sm text-muted">{{ rm(sumOf(done)) }}</span>
        <UIcon :name="sortedOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" class="size-4 text-dimmed" />
      </button>
      <ul v-if="sortedOpen" class="divide-y divide-default border-y border-default">
        <li v-for="t in done" :key="t.documentId">
          <button type="button" class="value-row with-action min-h-14 w-full rounded-lg px-2 py-2 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary" @click="open(t)">
            <span class="min-w-0"><span class="block text-highlighted">{{ transferDay(t) }}</span><span class="block text-sm wrap-anywhere text-muted">{{ answerWords({ what: t.what ?? 'none', sourceId: t.sourceId, sourceName: null }, sources) }}</span></span>
            <span class="money">{{ t.amountSen ? rm(t.amountSen) : '' }}</span>
            <UIcon name="i-lucide-pencil" class="size-4 text-dimmed" /><span class="sr-only">Change this transfer</span>
          </button>
        </li>
      </ul>
    </div>

    <UModal v-model:open="panel" :title="opened ? `${opened.amountSen ? rm(opened.amountSen) : 'Money'} from ${payer}` : undefined" description="One transfer">
      <template #body><TransferOne v-if="opened" :key="opened.documentId" :transfer="opened" :person-id="personId" :sources="sources" @done="panel = false" /></template>
    </UModal>
  </section>
</template>
