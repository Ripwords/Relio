<script setup lang="ts">
import type { SourceInYear } from '~~/server/services/income'
import type { AcceptedTotals, DocumentPair, JobPayslips } from '~~/server/services/payslips'
import type { FigureProof } from '~~/server/services/proof'
import { payChanges, payGap, payLevels, type PayGap, type PayLine } from '~~/shared/pay-levels'
import { disagreeLine, totalsOffer } from '~~/shared/payslip-totals'
import { payIn } from '~~/shared/pay'
import { SIDE_WORK_NAME, countsAsBusiness, sideWorkOf } from '~~/shared/side-work'
import { countOf, transferMonths } from '~~/shared/transfers'

export type IncomeAction = 'pay' | 'bonus' | 'leftJob' | 'payment' | 'cost' | 'edit'
const { source, year, today, payslips } = defineProps<{
  source: SourceInYear, year: number, today: string
  /** The payslips kept for this job, month by month. Only a job has them. */
  payslips?: JobPayslips
}>()
const emit = defineEmits<{ open: [action: IncomeAction, entryId?: string] }>()
const { act, busy } = useAct()
const all = ref(false)

const kind = computed(() => source.kind === 'job' ? 'Job' : source.kind === 'other' ? 'Other income'
  : (w => w ? SIDE_WORK_NAME[w] : 'Side work')(sideWorkOf(source)))
const oneOff = computed(() => source.kind === 'side' && source.isRegular === false)
/** The dates of side or other income, when it has any of its own: one-off work only once the person gave them. */
const runs = computed(() => source.kind === 'job' || (oneOff.value && !source.hasDates) ? null : runsText(source.startDate, source.endDate))
/** Its dates cover this year and nothing is recorded in it. */
const noAmountYet = computed(() => !!runs.value && source.basis === 'unknown' && !source.outside)
interface Line {
  id: string, action: IncomeAction, text: string, detail: string | null, amount: string, monthly?: boolean
  date?: string
  /** A payment accepted from a notice of money received opens that document. */
  to?: { path: string, query: { document: string } }
  /** A payment or cost typed by hand: the documents that support it, and the ones that may. Left out where the page loaded none. */
  proof?: FigureProof
  kind?: 'paid' | 'cost'
}
const proofs = useNuxtData<ProofMap>('proof').data
/** The payment or cost whose picker of documents is open. */
const attaching = ref<string | null>(null)
/** The documents filed under this year that prove the income in general, such as its EA form. */
const general = computed(() => proofs.value?.[source.id]?.documents ?? [])
/** Whole single months, such as payslip months recorded as paid, fold into one row that opens. */
const months = computed(() => source.kind === 'job' ? monthsPaid(year, payIn(year, source)) : null)
const monthsOpen = ref(false)
const lines = computed((): Line[] => [
  ...payIn(year, source).map(({ line, from, to }): Line => months.value?.ids.includes(line.id)
    ? { id: line.id, action: 'pay', text: monthName(Number(from.slice(5, 7))), detail: null, amount: rm(line.monthlySen) }
    : { id: line.id, action: 'pay', text: periodText(from, to, year).replace(/^f/, 'F'), detail: null, amount: rm(line.monthlySen), monthly: true }),
  ...source.events.filter(e => e.kind !== 'rate' && !e.documentId).map((e): Line => ({
    id: e.id, action: e.kind === 'bonus' ? 'bonus' : e.kind === 'cost' ? 'cost' : 'payment',
    text: e.label ?? incomeEvent[e.kind].label, detail: e.label && e.kind === 'cost' ? `${shortDay(e.date)}, cost` : shortDay(e.date),
    amount: rm(e.kind === 'cost' ? -e.amountSen : e.amountSen), date: e.date,
    ...(e.kind === 'paid' || e.kind === 'cost' ? { kind: e.kind, proof: proofs.value?.[e.id] } : {}),
  })),
])
/** A one-off job is a short list of phases, so its bank transfers are rows of that list, in date order, and not a section of their own. */
const rows = computed((): Line[] => !oneOff.value ? lines.value : [
  ...lines.value,
  ...source.events.flatMap((e): Line[] => e.documentId
    ? [{ id: e.id, action: 'payment', text: e.label ?? 'Bank transfer', detail: e.label ? `${shortDay(e.date)}, bank transfer` : shortDay(e.date), amount: rm(e.amountSen), date: e.date, to: { path: '/records', query: { document: e.documentId } } }]
    : []),
].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')))
// A job's pay lines come first and matter most, so only long lists of payments are shortened.
const hidden = computed(() => source.kind === 'job' || all.value || rows.value.length <= 6 ? 0 : rows.value.length - 5)
const overridden = computed(() => source.basis === 'entered' && source.entriesSen !== null)
/** Payments accepted from notices of money received, month by month, so a year of them is twelve rows at most. Each opens to its transfers. */
const received = computed(() => transferMonths(source.events, year))
const receivedCount = computed(() => received.value.reduce((n, m) => n + m.payments.length, 0))
const receivedSen = computed(() => received.value.reduce((n, m) => n + m.sen, 0))
const receivedOpen = ref(new Set<number>())
function openMonth(month: number): void {
  const next = new Set(receivedOpen.value)
  if (!next.delete(month)) next.add(month)
  receivedOpen.value = next
}
/** True when the transfers are everything recorded for the year, so the choice is between them and the typed total. */
const onlyTransfers = computed(() => receivedCount.value > 0 && source.entriesSen === receivedSen.value && !lines.value.length)
/** Drops the typed total so what is recorded counts. Undo types it back. */
async function useEntries(): Promise<void> {
  const typedSen = source.figures.totalSen
  if (!await act(() => send(`/api/income/${source.id}/year/${year}`, 'PUT', { totalSen: null }))) return
  const id = `entries-${source.id}-${Date.now()}`
  toast.add({ id, title: `${source.name} now counts ${rm(Math.max(0, source.entriesSen ?? 0))} for ${year}`, color: 'success', icon: 'i-lucide-check', duration: 10_000, actions: [{
    label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const,
    onClick: () => { toast.remove(id); void act(() => send(`/api/income/${source.id}/year/${year}`, 'PUT', { totalSen: typedSen }), 'Put back as it was') },
  }] })
}
const deductions = computed(() => {
  if (!payslips) return []
  return ([['Tax (PCB)', payslips.pcbSen], ['EPF', payslips.epfSen], ['SOCSO', payslips.socsoSen]] as const)
    .flatMap(([label, amount]) => amount === null ? [] : [{ label, amount: rm(amount) }])
})
const missing = computed(() => payslips && missingMonths(payslips))
/** The months with no payslip, to ask the mailbox for. Only offered to someone who has a mailbox connected. */
const missingPeriods = computed(() => (payslips?.months ?? []).flatMap((m, i) => m.state === 'missing' ? [`${year}-${String(i + 1).padStart(2, '0')}`] : []))
const { data: mailboxes } = useFetch('/api/mailboxes', { key: 'mailboxes' })
const { person } = await useScope()
const hasMail = computed(() => mailboxes.value?.some(m => m.personId === person.value?.id) ?? false)
const lookInMail = useMailLookup()
/** What brings a figure back that only some payslips show. */
const lackingFix = 'To count it, open that month\u2019s payslip above and read it again, or enter the year\u2019s total under Edit.'
/** One box for each month. A month with a payslip filed under this year opens it, or the first of several. */
const boxes = computed(() => (payslips?.months ?? []).map((m, i) => ({
  key: i, letter: monthName(i + 1).slice(0, 3), state: m.state, says: `${monthName(i + 1)}: ${monthState(m)}`,
  to: m.documentIds[0] ? { path: '/records', query: { document: m.documentIds[0] } } : null,
  look: m.state === 'found' ? 'bg-(--tint) text-primary' : m.state === 'disagree' ? 'border border-warning bg-warning/15 text-warning' : m.state === 'missing' ? 'border border-dashed border-inverted' : 'bg-elevated/60',
  icon: m.state === 'found' ? 'i-lucide-check' : m.state === 'disagree' ? 'i-lucide-triangle-alert' : null,
})))
/** The first month whose payslips may be one payslip read twice. It is not counted, and the totals are not offered, until the person settles it. */
const disagree = computed(() => {
  const at = payslips?.months.findIndex(m => m.state === 'disagree') ?? -1
  const month = payslips?.months[at]
  const line = payslips && disagreeLine(payslips.months)
  return month && line ? { line, month: monthName(at + 1), documentIds: month.documentIds, slips: month.slips, unclear: month.unclear } : null
})
/** What the payslips can do for the year's figures. Nothing is counted until the person accepts it here. */
const offer = computed(() => payslips ? totalsOffer(payslips, source.figures, source.basis === 'ea') : null)
const accepting = computed(() => offer.value && 'write' in offer.value ? offer.value : null)
/** Why the totals cannot be used yet. */
const waitingFor = computed(() => {
  if (!payslips || offer.value?.state !== 'incomplete') return null
  if (payslips.complete) return lacking.value ? `${unknown.value} That leaves nothing to count. ${lackingFix}` : 'None of these payslips shows tax, EPF or SOCSO, so there is nothing to count. Enter the year\u2019s totals under Edit.'
  const when = !payslips.over ? `${year} is over and every month is read` : missing.value ? 'every month is read' : disagree.value ? `${disagree.value.month} is settled` : 'the last month\u2019s payslip is read'
  return `You can use these totals once ${when}. To enter them yourself, choose Edit.`
})
const unknown = computed(() => payslips ? unknownLine(payslips) : null)
/** A figure only some payslips show has no total. Reading those payslips again is what brings it back. */
const lacking = computed(() => payslips ? lackingLine(payslips) : null)
const added = computed(() => payslips ? addedLine(payslips) : null)
/** The pay levels and bonuses the payslips show, when the records say something else. Nothing changes until the person presses for it. */
const changes = computed(() => payslips ? payChanges(year, payslips.months, source, payslips.over) : null)
const fresh = computed(() => changes.value?.lines.filter(l => l.differs) ?? [])
/** A pay line offered is more than the basic salary its payslips print, which is often the figure a person typed: say why once. */
const withAllowances = computed(() => {
  const levels = payslips ? payLevels(payslips.months, payslips.over).levels : []
  return fresh.value.some(l => l.kind === 'pay' && levels.some(level => level.month === l.month && level.basicSen !== null && level.basicSen < l.amountSen))
})
/** Pay too irregular to have levels, such as commission: only what the payslips add up to against the records, never beside the list of levels. */
const gap = computed(() => payslips && !changes.value ? payGap(year, payslips.months, source) : null)
/** Taking only some of the lines is the quiet way: until it is asked for, one press takes them all. */
const choosing = ref(false)
const left = ref<string[]>([])
const taking = computed(() => fresh.value.filter(l => !choosing.value || !left.value.includes(l.key)))
const tick = (key: string, on: boolean): void => { left.value = on ? left.value.filter(k => k !== key) : [...left.value, key] }
const toast = useToast()
const takePayOf = usePayslipPay(act)
const takePay = (seen: { lines: PayLine[] } | { gap: PayGap }, what: string): Promise<boolean> => takePayOf(source, year, seen, what)
async function usePay(): Promise<void> {
  const lines = taking.value
  if (!lines.length || !await takePay({ lines }, takenLine(lines))) return
  choosing.value = false
  left.value = []
}
/** Records each payslip month as it was paid. The months without a payslip keep the typed pay. */
async function useMonths(): Promise<void> {
  if (gap.value) await takePay({ gap: gap.value }, gapTakenLine(gap.value))
}
/** Counts the totals the person is looking at. Undo puts back exactly what was there, which may be nothing. */
async function countTotals(): Promise<void> {
  const accepted = accepting.value
  if (!accepted) return
  let previous: AcceptedTotals['previous'] = {}
  if (!await act(async () => { ({ previous } = await send<AcceptedTotals>(`/api/income/${source.id}/payslips`, 'POST', { year, figures: accepted.write })) })) return
  const id = `payslip-totals-${source.id}-${Date.now()}`
  toast.add({ id, title: `Payslip totals now count for ${year}`, description: endSentence(`${offerLine({ ...accepted, state: 'use' })}, from ${source.name}`), color: 'success', icon: 'i-lucide-check', duration: 10_000, actions: [{
    label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const,
    onClick: () => { toast.remove(id); void act(() => send(`/api/income/${source.id}/year/${year}`, 'PUT', previous), 'Put back as it was') },
  }] })
}
/** Says, or takes back, that each of these pairs of payslips is two payslips and not one read twice. */
const setApart = (pairs: DocumentPair[], different: boolean) => send<{ created: DocumentPair[] }>('/api/documents/distinct', 'PUT', { pairs, different })
/** The pairs the last press here newly called separate. A pair already called different in Records is not among them, so undoing the press leaves it. */
const pressed = ref<DocumentPair[]>([])
/** Counts every payslip of a month, because the person says they are separate and not one read twice. The way back stays on the card, under the months. */
async function countApart(): Promise<void> {
  const settled = disagree.value
  if (!settled?.unclear.length) return
  let created: DocumentPair[] = []
  if (await act(async () => { ({ created } = await setApart(settled.unclear, true)) }, `${settled.month}\u2019s payslips are added together`)) pressed.value = created
}
/**
 * What is counted as separate payslips on the person's word, each line with exactly what its Undo forgets. The last press here is one line,
 * while this card remembers it. Everything else, and everything after a reload, is one line for each pair of payslips.
 */
const apart = computed(() => payslips ? apartLines(payslips, pressed.value) : [])
const APART_SHOWN = 3
const apartAll = ref(false)
const apartShown = computed(() => apartAll.value ? apart.value : apart.value.slice(0, APART_SHOWN))
const actions = computed((): { action: IncomeAction, label: string }[] => source.kind !== 'job'
  ? [{ action: 'payment', label: oneOff.value ? 'Add a payment' : 'Add payment' }, { action: 'cost', label: 'Add cost' }]
  : [
      { action: 'pay', label: source.pay.length ? 'Pay changed' : 'Enter monthly pay' }, { action: 'bonus', label: 'Add bonus' },
      ...(source.endDate ? [] : [{ action: 'leftJob' as const, label: 'I left this job' }]),
      ...(source.basis !== 'ea' && today > `${year}-12-31` ? [{ action: 'edit' as const, label: 'Enter EA form' }] : []),
    ])
</script>

<template>
  <article :id="`income-${source.id}`" class="panel scroll-mt-6 space-y-3">
    <header>
      <div class="flex items-center justify-between gap-2">
        <div class="min-w-0">
          <h2>{{ source.name }}</h2>
          <p class="text-sm text-muted">
            {{ kind }}<template v-if="source.kind === 'job'"> · {{ periodText(source.startDate, source.endDate, year) }}</template><template v-else-if="runs && !noAmountYet"> · {{ runs }}</template>
          </p>
        </div>
        <UButton label="Edit" icon="i-lucide-pencil" color="neutral" variant="ghost" class="shrink-0" :aria-label="`Edit ${source.name}`" @click="emit('open', 'edit')" />
      </div>
      <div class="value-row with-action mt-2">
        <span class="text-sm text-muted">{{ incomeBasis[source.basis] }}</span>
        <span v-if="source.basis !== 'unknown'" class="money font-semibold text-highlighted">{{ rm(source.sen) }}</span>
      </div>
    </header>

    <p v-if="general.length" class="flex flex-wrap items-center gap-x-2 text-sm text-muted">
      <UIcon name="i-lucide-file-text" class="size-4 shrink-0" /><span>Proof:</span>
      <NuxtLink v-for="d in general" :key="d.id" :to="{ path: '/records', query: { document: d.id } }" class="min-w-0 wrap-anywhere text-default underline decoration-muted underline-offset-4 hover:decoration-inherit">{{ proofName(d) }}</NuxtLink>
    </p>

    <!-- What the payslips show against what is recorded: every level and bonus, so the list reads as the year, with only the lines the records lack marked. -->
    <section v-if="changes" class="flex flex-col items-start gap-2 notice" :aria-label="`Pay from the payslips of ${source.name}`">
      <h3 class="text-sm font-medium text-highlighted">From your payslips</h3>
      <ul class="w-full space-y-1.5 text-sm">
        <li v-for="line in changes.lines" :key="line.key" class="grid grid-cols-[1rem_minmax(0,1fr)] items-center gap-2">
          <UCheckbox v-if="choosing && line.differs" :model-value="!left.includes(line.key)" :aria-label="`Use: ${payLineText(line)}`" @update:model-value="(on: boolean | 'indeterminate') => tick(line.key, on === true)" />
          <UIcon v-else :name="line.differs ? 'i-lucide-plus' : 'i-lucide-check'" class="size-4" :class="line.differs ? 'text-primary' : 'text-dimmed'" />
          <span class="min-w-0 break-words" :class="line.differs ? 'text-default' : 'text-muted'">
            <span class="tabular-nums" :class="line.differs ? 'font-medium text-highlighted' : ''">{{ payLineText(line) }}</span>
            {{ ' ' }}<span class="inline-block text-muted">· {{ payLineNote(line) }}</span>
          </span>
        </li>
      </ul>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <UButton label="Use these" variant="soft" :loading="busy" :disabled="!taking.length" @click="usePay" />
        <UButton v-if="fresh.length > 1 && !choosing" label="Choose which" color="neutral" variant="link" class="px-0" @click="choosing = true" />
      </div>
      <p class="text-sm text-muted"><template v-if="withAllowances">Monthly pay includes allowances. </template>{{ choosing ? 'Only the ticked lines are recorded' : 'Nothing changes until you press' }}, and you can undo it.</p>
    </section>
    <!-- Irregular pay has no levels to list: one line with the two totals, and one press to record the payslip months as paid. -->
    <section v-else-if="gap" class="flex flex-col items-start gap-2 notice" :aria-label="`Pay from the payslips of ${source.name}`">
      <h3 class="text-sm font-medium text-highlighted">From your payslips</h3>
      <p class="min-w-0 text-sm break-words text-default">{{ payGapLine(gap, payslips?.over ?? false) }}</p>
      <UButton label="Use payslip amounts" variant="soft" :loading="busy" @click="useMonths" />
    </section>

    <!-- Dates that cover a year with nothing in it: say so once, with the way to add it, and guess no share of another year's amount. -->
    <p v-if="noAmountYet" class="flex flex-wrap items-center gap-x-2 text-sm text-muted">
      <span class="min-w-0">Runs {{ runs }} · no amount for {{ year }} yet</span>
      <UButton label="Add" color="neutral" variant="link" class="px-0" :aria-label="`Add a payment to ${source.name} for ${year}`" @click="emit('open', 'payment')" />
    </p>
    <p v-if="source.outside" class="text-sm text-muted">Outside its dates<template v-if="!oneOff"> ({{ runs }})</template>. What is recorded for {{ year }} still counts.</p>

    <div v-if="rows.length">
      <h3 class="pb-1 text-sm font-medium text-highlighted">{{ source.kind === 'job' ? 'Pay and bonuses' : 'Payments and costs' }}</h3>
      <UButton v-if="hidden" :label="`Show ${hidden} earlier`" color="neutral" variant="link" class="px-0" @click="all = true" />
      <ul class="divide-y divide-default border-t border-default">
        <template v-for="line in rows.slice(hidden)" :key="line.id">
          <li v-if="months && line.id === months.ids[0]">
            <button type="button" class="value-row with-action min-h-11 w-full py-2 text-left" :aria-expanded="monthsOpen" @click="monthsOpen = !monthsOpen">
              <span class="min-w-0 grow"><span class="block break-words">{{ monthsPaidText(months) }}</span><span class="block text-sm text-muted">Month by month</span></span>
              <span class="money">{{ rm(months.totalSen) }}</span>
              <UIcon :name="monthsOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" class="row-end" />
            </button>
          </li>
          <li v-if="line.to">
            <NuxtLink :to="line.to" class="value-row with-action min-h-11 py-2 outline-primary focus-visible:outline-2" :aria-label="`Open the document for ${line.text}, ${line.amount}`">
              <span class="min-w-0 grow"><span class="block wrap-anywhere">{{ line.text }}</span><span v-if="line.detail" class="block text-sm text-muted">{{ line.detail }}</span></span>
              <span class="money">{{ line.amount }}</span>
              <UIcon name="i-lucide-file-text" class="row-end" />
            </NuxtLink>
          </li>
          <!-- A payment or cost: pressing it changes it, and the last column is the way to its document, or to attaching one. -->
          <li v-else-if="line.proof && line.kind && person">
            <div class="value-row with-action">
              <button type="button" class="col-span-2 grid min-h-11 grid-cols-subgrid items-center rounded-md py-2 text-left outline-primary hover:bg-elevated focus-visible:outline-2" @click="emit('open', line.action, line.id)">
                <span class="min-w-0"><span class="block break-words">{{ line.text }}</span><span class="block text-sm text-muted">{{ line.detail }}<template v-if="!line.proof.documents.length"> · No document</template></span></span>
                <span class="money">{{ line.amount }}</span>
                <span class="sr-only">Change</span>
              </button>
              <UButton v-if="line.proof.documents[0]" :to="{ path: '/records', query: { document: line.proof.documents[0].id } }" icon="i-lucide-file-text" color="neutral" variant="ghost" class="col-start-3 size-11 justify-center justify-self-center" :aria-label="`Open the document for ${line.text}, ${line.amount}`" />
              <UButton v-else icon="i-lucide-paperclip" color="neutral" variant="ghost" class="col-start-3 size-11 justify-center justify-self-center" :aria-label="`Attach a document to ${line.text}, ${line.amount}`" @click="attaching = line.id" />
            </div>
            <ProofHint class="-mt-1 pb-1" :proof="line.proof" :target="{ eventId: line.id }" :what="`${line.text}, ${line.amount}`" :person-id="person.id" :year="year" :kind="line.kind" :open="attaching === line.id" @update:open="(open: boolean) => { attaching = open ? line.id : null }" />
          </li>
          <li v-else-if="!months?.ids.includes(line.id) || monthsOpen">
            <button type="button" class="value-row with-action min-h-11 w-full py-2 text-left" :class="months?.ids.includes(line.id) ? 'pl-4' : ''" @click="emit('open', line.action, line.id)">
              <span class="min-w-0 grow"><span class="block break-words">{{ line.text }}</span><span v-if="line.detail" class="block text-sm text-muted">{{ line.detail }}</span></span>
              <span class="money">{{ line.amount }}<span v-if="line.monthly" class="block text-sm text-muted">a month</span></span>
              <UIcon name="i-lucide-pencil" class="row-end" />
              <span class="sr-only">Change</span>
            </button>
          </li>
        </template>
      </ul>
    </div>

    <!-- Shown once at least one payslip has been read, counted or in doubt, so nobody who keeps none is asked for twelve. The payslips come from AI reading; their totals count only once accepted here. -->
    <section v-if="payslips && (payslips.found || disagree)" class="space-y-2" :aria-label="`Payslips for ${year}`">
      <div class="flex items-center justify-between gap-2">
        <h3 class="font-medium text-highlighted">Payslips</h3>
        <span class="text-sm text-muted">{{ payslips.found }} of {{ payslips.expected }} read</span>
      </div>
      <ol class="grid grid-cols-6 gap-1 sm:grid-cols-12">
        <li v-for="box in boxes" :key="box.key" class="min-w-0 text-center text-sm" :class="box.state === 'outside' ? 'text-dimmed' : 'text-muted'">
          <NuxtLink v-if="box.to" :to="box.to" :aria-label="`${box.says}. Open it`" :title="box.says" class="block rounded-sm outline-primary focus-visible:outline-2 focus-visible:outline-offset-2">
            <span class="flex h-7 items-center justify-center rounded-sm" :class="box.look"><UIcon v-if="box.icon" :name="box.icon" class="size-4" /></span>
            <span aria-hidden="true">{{ box.letter }}</span>
          </NuxtLink>
          <div v-else :title="box.says">
            <span class="flex h-7 items-center justify-center rounded-sm" :class="box.look"><UIcon v-if="box.icon" :name="box.icon" class="size-4" /></span>
            <span aria-hidden="true">{{ box.letter }}</span>
            <span class="sr-only">{{ box.says }}</span>
          </div>
        </li>
      </ol>
      <div v-if="missing" class="flex flex-wrap items-center gap-x-3 text-sm">
        <p class="font-medium text-highlighted">{{ missing }}</p>
        <UButton v-if="hasMail && person" :label="lookLabel(missingPeriods.length)" icon="i-lucide-mail-search" variant="link" class="px-0" @click="lookInMail({ personId: person.id, job: { id: source.id, name: source.name, months: missingPeriods } })" />
      </div>
      <dl v-if="deductions.length" class="grid gap-1 rounded-lg bg-elevated/60 px-3 py-2 text-sm sm:grid-flow-col sm:auto-cols-fr sm:gap-3 sm:py-3">
        <div v-for="line in deductions" :key="line.label" class="flex justify-between gap-2 sm:block">
          <dt class="text-muted">{{ line.label }}</dt>
          <dd class="text-right font-medium text-highlighted tabular-nums sm:text-left sm:text-base">{{ line.amount }}</dd>
        </div>
      </dl>
      <p v-if="added" class="text-sm text-muted">{{ added }}</p>
      <!-- Adding payslips together on the person's word changes the tax counted, so the way back stays here and not in a message that goes away. -->
      <div v-for="line in apartShown" :key="`${line.month} ${line.pairs.map(p => `${p.a} ${p.b}`).join(' ')}`" class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
        <span class="min-w-0">{{ line.text }}</span>
        <UButton v-for="slip in line.open" :key="slip.id" :to="{ path: '/records', query: { document: slip.id } }" :label="slip.label" color="neutral" variant="link" class="px-0" />
        <UButton label="Undo" color="neutral" variant="outline" :aria-label="`Undo: ${line.text}`" :loading="busy" @click="act(() => setApart(line.pairs, false), 'Put back as it was')" />
      </div>
      <UButton v-if="apart.length > apartShown.length" :label="`and ${apart.length - apartShown.length} more`" color="neutral" variant="link" class="px-0" @click="apartAll = true" />
      <!-- Two payslips for one month that may be one read twice. Neither is counted until the person says which it is. -->
      <div v-if="disagree" class="flex flex-col items-start gap-2 notice">
        <p class="text-sm text-default">{{ disagree.line }}</p>
        <div class="flex flex-wrap gap-2">
          <UButton v-for="(id, i) in disagree.documentIds" :key="id" :to="{ path: '/records', query: { document: id } }" :label="`Open payslip ${i + 1}`" color="neutral" variant="outline" />
        </div>
        <p class="text-sm text-muted">They show the same pay with different figures, so they may be one payslip read twice. {{ disagree.month }} is not counted until this is settled. If one is a copy, open it and move it to the bin. If they are {{ disagree.slips === 2 ? 'two' : 'separate' }} payslips, such as pay in {{ disagree.slips === 2 ? 'two ' : '' }}parts, say so here and they are added. You can undo that here afterwards.</p>
        <UButton :label="separateLabel(disagree.slips)" color="neutral" variant="ghost" :loading="busy" @click="countApart" />
      </div>
      <p v-if="lacking && !accepting && !(payslips.complete && waitingFor)" class="text-sm text-muted">{{ lacking }} {{ lackingFix }}</p>
      <div v-if="accepting" class="flex flex-col items-start gap-2 notice">
        <p class="text-sm text-default">
          <template v-if="accepting.state === 'use'">Use these deductions for {{ year }}?</template>
          <template v-else>Your payslips add up differently from the figures in use:</template>
          <span v-if="accepting.state === 'update' || Object.keys(accepting.write).length !== deductions.length" class="block font-medium text-highlighted tabular-nums">{{ offerLine(accepting) }}</span>
        </p>
        <UButton :label="accepting.state === 'use' ? 'Use these totals' : 'Update from payslips'" variant="soft" :loading="busy" @click="countTotals" />
        <p v-if="unknown || source.basis !== 'ea'" class="text-sm text-muted">
          <template v-if="unknown">{{ unknown }} </template>
          <template v-if="lacking">{{ lackingFix }} </template>
          <template v-if="source.basis !== 'ea'">Your pay stays an estimate until you enter the EA form.</template>
        </p>
      </div>
      <p v-else-if="offer?.state === 'matches'" class="flex items-center gap-1.5 text-sm text-default"><UIcon name="i-lucide-circle-check" class="size-4 shrink-0 text-success" />Matches your payslips</p>
      <p v-else-if="offer?.state === 'ea'" class="text-sm text-muted">The figures from your EA form are used, not these.</p>
      <p v-else-if="waitingFor" class="text-sm text-muted">{{ waitingFor }}</p>
    </section>

    <!-- Payments that came from notices of money received. Each one opens its document, so the proof is one press away. -->
    <section v-if="received.length && !oneOff" :aria-label="`Bank transfers to ${source.name}`">
      <h3 class="value-row pb-1 text-sm font-medium text-highlighted"><span class="min-w-0">From bank transfers · {{ countOf(receivedCount) }}</span><span class="money">{{ rm(receivedSen) }}</span></h3>
      <ul class="divide-y divide-default border-t border-default">
        <li v-for="m in received" :key="m.month">
          <button type="button" class="value-row with-action min-h-11 w-full py-2 text-left" :aria-expanded="receivedOpen.has(m.month)" @click="openMonth(m.month)">
            <span class="min-w-0">{{ monthName(m.month) }}<span v-if="m.payments.length > 1" class="text-muted"> · {{ countOf(m.payments.length) }}</span></span>
            <span class="money">{{ rm(m.sen) }}</span>
            <UIcon :name="receivedOpen.has(m.month) ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" class="row-end" />
          </button>
          <ul v-if="receivedOpen.has(m.month)" class="pb-1">
            <li v-for="p in m.payments" :key="p.id">
              <NuxtLink :to="{ path: '/records', query: { document: p.documentId } }" class="value-row with-action min-h-11 rounded-lg py-2 pl-4 outline-primary hover:bg-elevated focus-visible:outline-2" :aria-label="`Open the document for ${shortDay(p.date)}, ${rm(p.amountSen)}`">
                <span class="min-w-0"><span class="block">{{ shortDay(p.date) }}</span><span v-if="p.label" class="block text-sm wrap-anywhere text-muted">{{ p.label }}</span></span>
                <span class="money">{{ rm(p.amountSen) }}</span>
                <UIcon name="i-lucide-file-text" class="row-end" />
              </NuxtLink>
            </li>
          </ul>
        </li>
      </ul>
    </section>

    <p v-if="oneOff && source.years.length > 1" class="text-sm text-muted">{{ yearsLine(source.years) }}</p>

    <div v-if="overridden" class="flex flex-col items-start gap-2">
      <p v-if="onlyTransfers" class="text-sm text-default">{{ countOf(receivedCount) }} add up to {{ rm(receivedSen) }}; you entered {{ rm(source.sen) }}. The total you entered is used.</p>
      <p v-else class="text-sm text-muted">The total you entered is used. The payments and costs above are not counted.</p>
      <UButton :label="onlyTransfers ? 'Use the transfers' : `Use payments and costs (${rm(Math.max(0, source.entriesSen ?? 0))})`" color="neutral" variant="outline" :loading="busy" @click="useEntries" />
    </div>
    <p v-else-if="source.basis === 'entries' && (source.entriesSen ?? 0) < 0" class="text-sm text-muted">Costs are {{ rm(-(source.entriesSen ?? 0)) }} more than payments. {{ lossText(countsAsBusiness(source)) }}</p>
    <p v-else-if="source.basis === 'ea' && lines.length" class="text-sm text-muted">The EA form total is used, so the pay and bonuses above are not added to it.</p>

    <footer class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <UButton v-for="a in actions" :key="a.label" :label="a.label" color="neutral" :variant="a.action === 'leftJob' ? 'ghost' : 'outline'" @click="emit('open', a.action)" />
      <NuxtLink to="#income-overview" class="ml-auto inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary hover:underline">
        <UIcon name="i-lucide-arrow-up" class="size-4" />Back to overview
      </NuxtLink>
    </footer>
  </article>
</template>
