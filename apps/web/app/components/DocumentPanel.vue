<script setup lang="ts">
import type { Claimant } from '@relio/tax-rules'
import type { BinnedCopies, DocumentItem, Support } from '~~/server/services/documents'
import type { ReadOut } from '~~/server/services/job-kinds'
import type { TakenProof } from '~~/server/services/proof'
import type { ReadResult } from '~~/server/services/reading'
import type { NamedHabit } from '~~/server/services/repeat-bills'
import type { YearView } from '~~/server/services/year'
import { BIN_AT_ONCE } from '~~/shared/duplicates'
import { saysSomething } from '~~/shared/statements'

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
/** Whose it is. It is listed under the person in view, so that is its owner until another is chosen here. */
const { people } = await useScope()
const owner = ref(view.person.id)
const result = ref<ReadResult>()
const claiming = ref(false)
const claimId = ref<string>()
/** The income, or one payment or cost of it, chosen to use this as proof for: `source <id>` or `event <id>`. */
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
const proof = computed(() => documentProof(item, form.kind, view))
const relief = computed(() => proof.value.relief)
const income = computed(() => proof.value.income)
// Use the year's existing payslip links, including slips matched to a job without a manual proof link.
const payJobs = computed(() => item.pay ? view.sources.filter(s => s.kind === 'job' && (
  item.sources.some(link => link.id === s.id)
  || view.payslips.some(p => p.sourceId === s.id && p.months.some(m => m.documentIds.includes(item.id)))
)) : [])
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
    ...(owner.value !== view.person.id ? { personId: owner.value } : {}),
  }
  if (!Object.keys(changes).length) return
  await send(`/api/documents/${item.id}`, 'PATCH', changes)
  if (changes.year) emit('moved', changes.year)
  // It is someone else's now, so it is no longer in this list.
  if (changes.personId) emit('close')
}

const askPassword = usePassword()
/** The server does the reading, so it finishes even when this is closed. */
const jobs = useJobs()
const toast = useToast()
/** Reading can find that it belongs to another year. The page goes there with it. */
function follow(year: number): void {
  if (year === item.year) return
  toast.add({ title: `This is from ${year}, so it is now in your ${year} records.`, color: 'info', icon: 'i-lucide-calendar', duration: 10_000 })
  emit('moved', year)
}
const readIt = async (): Promise<void> => {
  const { result: read } = await jobs.run<ReadOut>(`/api/documents/${item.id}/read`)
  if (!read) return
  result.value = read
  follow(read.year)
}
async function read(): Promise<void> {
  let locked = false
  await reader.act(() => readIt().catch((error: unknown) => {
    if (!(error instanceof JobProblem) || error.kind !== 'refused-423') throw error
    locked = true
  }))
  if (locked && await askPassword(async (password) => { follow((await send<{ year: number }>(`/api/documents/${item.id}/unlock`, 'POST', { password })).year) })) await reader.act(readIt)
}
/** Its lines as a premium statement, judged by the rules as the records stand: here whenever the document is opened, not only after a reading. */
const statement = computed(() => view.statements.find(s => s.documentId === item.id))
/** What only the person can check before confirming the claims its lines made. */
const checks = computed(() => [...new Set((statement.value?.lines ?? []).flatMap(l => l.state === 'suggested' && l.check ? [l.check] : []))])
/** What a reading found that is not kept as a line: it is said until the panel closes. */
const unfiled = computed(() => statement.value ? [] : result.value?.unfiled ?? [])
/** The figures kept from the last reading, so they are here whenever the document is opened. */
const payRows = computed(() => !item.pay ? [] : ([
  ['Gross pay', item.pay.grossSen], ['Basic salary', item.pay.basicSen], ['Tax deducted (PCB)', item.pay.pcbSen], ['EPF', item.pay.epfSen], ['SOCSO and EIS', item.pay.socsoSen],
] as const).flatMap(([name, sen]) => sen === null ? [] : [{ name, amount: rm(sen) }]))
/** What the claim form starts with: what a reading found, or else what this issuer's other bills are under. */
const start = computed<{ code?: string | null, claimant?: Claimant | null, childId?: string | null }>(() => result.value?.code || !habit ? { code: result.value?.code } : habit)
const fields = useTemplateRef('fields')
async function claimIt(): Promise<void> {
  if (!fields.value?.reportValidity()) return
  if (await act(save)) claiming.value = true
}
type Target = { claimId: string } | { sourceId: string } | { eventId: string }
/** Uses this document as proof for a claim, an income or one payment, then empties the picker: what was chosen is no longer a choice. */
async function useAsProof(target: Target): Promise<void> {
  if (!await act(() => send(`/api/documents/${item.id}/link`, 'POST', target), income.value?.moves && 'sourceId' in target ? 'Moved' : 'Added as proof')) return
  claimId.value = undefined
  sourceId.value = undefined
}
/** What the income picker offers: each income in general, then the payments and costs of exactly this amount. */
const incomeChoices = computed(() => [
  ...(income.value?.choices ?? []).map(s => ({ label: s.name, value: `source ${s.id}` })),
  ...(income.value?.figures ?? []).map(f => ({ label: `${f.sourceName} · ${supportFigure(f)}`, value: `event ${f.event.id}` })),
])
const chosenTarget = computed((): Target | null => {
  const [what, id] = (sourceId.value ?? '').split(' ')
  return !id ? null : what === 'event' ? { eventId: id } : { sourceId: id }
})
/** Enough to tell two claims under one relief apart: what it was for, when that was noted. */
const claimLabel = (c: YearView['claims'][number]): string => [c.name, c.note || c.vendors[0], rm(c.amountSen)].filter(Boolean).join(', ')
async function bin(): Promise<void> {
  if (await act(() => send(`/api/documents/${item.id}`, 'DELETE'), 'Moved to the bin for 30 days')) emit('close')
}

/** What to offer for the copies of this bill. With three or more, the person ticks which ones go: nothing goes that is not ticked. */
const choice = computed(() => copies.length ? duplicateChoice(item, copies) : null)
/** One solid button at a time: settle the copies, else confirm what waits or start the first claim, else save. */
const primary = computed(() => choice.value && choice.value.action !== 'none' ? 'duplicate' : relief.value?.lead ?? 'save')
const several = computed(() => copies.length > 1)
const what = computed(() => item.kind === 'income' ? 'pay document' : item.kind === 'transfer' ? 'notice' : 'bill')
/** The copies a confirmed claim uses, with what for. They are the ones that stay, so they are named first. */
const claimedFor = computed(() => {
  const to = choice.value
  const used: [string, string][] = to?.action === 'none' ? to.claimed.map(c => [c.copy.id, c.usedFor]) : to?.action === 'binThis' ? [[to.keep.id, to.otherUsedFor]] : []
  return new Map(used)
})
const ordered = computed(() => [...copies.filter(c => claimedFor.value.has(c.id)), ...copies.filter(c => !claimedFor.value.has(c.id))])
/** The copy that stays: the one a confirmed claim uses when there is one, else the open document. */
const kept = computed(() => choice.value?.action === 'binThis' ? choice.value.keep : item)
/** The copies that can be ticked for the bin. Each must be a copy of the one that stays, by that one's own list, or the press would be refused. */
const pickable = computed(() => {
  const to = choice.value
  if (!to || to.action === 'none') return []
  const theirs = new Set(kept.value.duplicateOf)
  return to.bin.filter(c => to.action === 'keepThis' || theirs.has(c.id))
})
/** What is ticked before the person chooses: only a copy dated the same as the one that stays. */
const picks = computed(() => new Map(copyPicks(kept.value, pickable.value, what.value).map(pick => [pick.copy.id, pick])))
/** What the person ticked or unticked themselves. */
const chosen = reactive(new Map<string, boolean>())
const isTicked = (id: string): boolean => chosen.get(id) ?? picks.value.get(id)?.ticked ?? false
const ticked = computed(() => pickable.value.filter(c => isTicked(c.id)))
function tick(id: string, event: Event): void {
  if (event.target instanceof HTMLInputElement) chosen.set(id, event.target.checked)
}
/** The server takes no more than this in one press, the open document counted when it goes too. */
const tooMany = computed(() => ticked.value.length + (choice.value?.action === 'binThis' ? 1 : 0) > BIN_AT_ONCE)
/** The dates of the open document and the copy it is settled against, when they differ. */
const datesApart = computed(() => {
  const to = choice.value
  if (to?.action === 'binThis') return dateApart(item, to.keep)
  const [only] = copies
  return !several.value && only ? dateApart(item, only) : null
})
/**
 * What was just done about a possible duplicate, with a way back. It is said here while the panel stays open:
 * an open panel hides the rest of the page, toasts included, from the keyboard and from screen readers.
 */
const last = ref<{ title: string, description: string | undefined, undo: () => Promise<unknown> }>()
/**
 * Takes this document off as proof. No figure changes and nothing is deleted, except the payment a notice of money received added,
 * which the line says before it is pressed. It is said here with Undo, which puts back exactly what was there.
 */
async function removeProof(target: Target, name: string, also = ''): Promise<void> {
  let taken: TakenProof | undefined
  if (!await act(async () => { taken = await send<TakenProof>(`/api/documents/${item.id}/unlink`, 'POST', target) }) || !taken?.removed) return
  const back = taken
  done(`No longer proof for ${name}`, also || ('claimId' in target ? 'The claim stays as it is, without this document.' : 'No amount changed.'), () => send(`/api/documents/${item.id}/unlink-undo`, 'POST', { ...back }))
  // The line was at the bottom of a long panel and what is said about it is at the top, so the panel goes there.
  await nextTick()
  said.value?.scrollIntoView({ block: 'start' })
}
const said = useTemplateRef<HTMLElement>('said')
const supportTarget = (s: Support): Target => s.event ? { eventId: s.event.id } : { sourceId: s.sourceId }
const supportName = (s: Support): string => [s.sourceName, supportFigure(s)].filter(Boolean).join(' · ')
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
/** Moves copies to the bin, all in one step, because another is kept. Their suggested claims go with them, and come back with Undo. */
async function settle(binned: DocumentItem[], kept: DocumentItem): Promise<boolean> {
  const [first, ...rest] = binned
  if (!first) return false
  let did: BinnedCopies | undefined
  const ok = await act(async () => { did = await send<BinnedCopies>(`/api/documents/${first.id}/duplicate`, 'POST', { keptId: kept.id, alsoIds: rest.map(c => c.id) }) })
  if (!ok || !did) return false
  const { claims: taken, binned: [moved, ...also] } = did
  // Another window got there first: nothing was moved, so there is nothing to say or undo.
  if (!moved) return true
  const [self, many] = [binned.includes(item), also.length > 0]
  done(
    self
      ? many ? `This and ${plural(also.length, 'other copy', 'other copies')} moved to the bin` : 'This copy moved to the bin'
      : several.value ? `${plural(also.length + 1, 'copy', 'copies')} moved to the bin` : 'The other copy moved to the bin',
    [
      taken.length ? many ? `${plural(taken.length, 'suggested claim')} went with them.` : `${taken.length > 1 ? 'Its suggested claims' : 'Its suggested claim'} went with it.` : '',
      many ? 'They are deleted for good after 30 days.' : 'It is deleted for good after 30 days.',
    ].filter(Boolean).join(' '),
    () => send(`/api/documents/${moved}/duplicate-undo`, 'POST', { claims: taken, alsoIds: also }),
    self,
  )
  return true
}
/** Only the copies handed in go: with three or more, the ones the person ticked. */
const keepThis = (others: DocumentItem[]) => settle(others, item)
/** The claimed copy is the one kept. This one goes, and the ticked copies with it. */
async function binThis(kept: DocumentItem, others: DocumentItem[]): Promise<void> {
  if (await settle([item, ...others], kept)) emit('close')
}
/** Says this document is a different bill from every copy named, in one step. Undo forgets only the pairs that step made. */
async function different(others: DocumentItem[]): Promise<void> {
  const say = (otherIds: string[], yes: boolean) => send<{ created: { a: string, b: string }[] }>(`/api/documents/${item.id}/distinct`, 'PUT', { otherIds, different: yes })
  const many = others.length > 1
  let made: string[] = []
  if (!await act(async () => { made = (await say(others.map(c => c.id), true)).created.map(({ a, b }) => a === item.id ? b : a) })) return
  done(
    many ? 'Kept as a different bill' : 'Both kept',
    many ? `It will not be compared with those ${others.length} copies again.` : 'They will not be asked about again.',
    async () => { if (made.length) await say(made, false) },
  )
}
</script>

<template>
  <div class="space-y-5">
    <section v-if="last && !item.binnedAt" ref="said" class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/25 bg-success/10 p-4 text-sm" aria-label="What was just done">
      <div role="status" class="min-w-0">
        <p class="flex items-center gap-2 text-base font-medium text-highlighted"><UIcon name="i-lucide-check" class="size-5 shrink-0 text-success" />{{ last.title }}</p>
        <p v-if="last.description" class="text-muted">{{ last.description }}</p>
      </div>
      <UButton label="Undo" color="neutral" variant="outline" :loading="busy" @click="undoLast" />
    </section>
    <section v-if="choice && !item.binnedAt && !claiming" class="space-y-3 notice text-sm" aria-label="Possible duplicate">
      <h3 class="flex items-center gap-2 text-base font-medium text-highlighted"><UIcon name="i-lucide-copy" class="size-5 shrink-0 text-warning" />{{ several ? `This may be kept ${copies.length + 1} times` : 'This may be kept twice' }}</h3>
      <div class="min-w-0">
        <p class="text-muted">It looks like the same {{ what }} as:</p>
        <ul v-if="several" class="max-h-96 space-y-1 overflow-y-auto" aria-label="The other copies">
          <li v-for="copy in ordered" :key="copy.id" class="flex items-start gap-2">
            <label v-if="picks.has(copy.id)" class="flex min-h-10 min-w-0 flex-1 cursor-pointer items-start gap-3 py-1">
              <input type="checkbox" class="mt-0.5 size-5 shrink-0 accent-primary" :checked="isTicked(copy.id)" :disabled="busy" @change="tick(copy.id, $event)">
              <span class="min-w-0 [overflow-wrap:anywhere]">
                <span class="block font-medium text-highlighted">{{ copyLine(copy).name }}</span>
                <span class="block text-muted">{{ copyLine(copy, item.year).how }}.</span>
                <span v-if="picks.get(copy.id)?.why" class="block text-default">Not ticked at first: {{ picks.get(copy.id)?.why }}.</span>
              </span>
            </label>
            <div v-else class="min-w-0 flex-1 py-1 pl-8 [overflow-wrap:anywhere]">
              <p class="font-medium text-highlighted">{{ copyLine(copy).name }}</p>
              <p class="text-muted">{{ copyLine(copy, item.year).how }}.</p>
              <p v-if="claimedFor.has(copy.id)" class="text-default">Used for {{ claimedFor.get(copy.id) }}, so it stays.</p>
              <p v-else-if="choice.action === 'binThis'" class="text-default">Not a copy of the one that stays, so it is left as it is.</p>
            </div>
            <button type="button" class="min-h-10 shrink-0 px-1 text-default underline decoration-muted underline-offset-4 hover:decoration-inherit" :aria-label="`Open ${copyLine(copy).name}`" @click="emit('open', copy.id)">Open</button>
          </li>
        </ul>
        <template v-else>
          <div v-for="copy in ordered" :key="copy.id">
            <button type="button" class="min-h-10 text-left font-medium text-highlighted underline decoration-muted underline-offset-4 [overflow-wrap:anywhere] hover:decoration-inherit" @click="emit('open', copy.id)">{{ copyLine(copy).name }}</button>
            <p class="text-muted">{{ copyLine(copy, item.year).how }}. Press it to compare.</p>
          </div>
        </template>
      </div>
      <template v-if="choice.action === 'binThis'">
        <p v-if="several" class="text-default">One copy is already used for {{ choice.otherUsedFor }}, so it stays. This one moves to the bin, and the ticked copies with it, with any claim that was only suggested for them. The rest stay.</p>
        <p v-else class="text-default">The other copy is already used for {{ choice.otherUsedFor }}, so it stays.</p>
        <p v-if="datesApart" class="text-default">The copy that stays is {{ datesApart }}. If they are two {{ what }}s, press {{ several ? 'This one is different' : 'They are different' }}.</p>
        <p v-if="tooMany" class="text-default">At most {{ BIN_AT_ONCE }} go to the bin in one press. Untick some, then do the rest.</p>
      </template>
      <template v-else-if="choice.action === 'none'">
        <p v-if="several" class="text-default">{{ choice.usedFor ? `This one is used for ${choice.usedFor}, and ${plural(choice.claimed.length, 'other copy is', 'other copies are')} claimed too` : `${choice.claimed.length} of the copies are claimed` }}, so nothing goes to the bin in one press. Counting one bill twice claims too much. Open each claimed copy and remove the claim that should not be there.</p>
        <p v-else class="text-default">Both are claimed: this one for {{ choice.usedFor }}, the other for {{ choice.claimed[0]?.usedFor }}. Counting one bill twice claims too much. Open each and remove the claim that should not be there.</p>
      </template>
      <template v-else-if="several">
        <p class="text-muted">Only the ticked copies move to the bin, with any claim that was only suggested for them. The rest stay.</p>
        <p v-if="!ticked.length" class="text-default">Nothing is ticked, so nothing would move. Tick the copies that are this same {{ what }}, or press This one is different.</p>
        <p v-else-if="tooMany" class="text-default">At most {{ BIN_AT_ONCE }} go to the bin in one press. Untick some, then do the rest.</p>
      </template>
      <template v-else>
        <p v-if="datesApart" class="text-default">The other copy is {{ datesApart }}. It may be a separate {{ what }}.</p>
        <p class="text-muted">Keeping this one moves the other copy to the bin, with any claim that was only suggested for it.</p>
      </template>
      <div class="flex flex-wrap gap-2">
        <UButton v-if="choice.action === 'keepThis'" :label="several ? `Keep this one and move ${ticked.length} to the bin` : 'Keep this one'" :loading="busy" :disabled="several && (!ticked.length || tooMany)" class="max-w-full text-left" :ui="{ label: 'text-clip whitespace-normal' }" @click="keepThis(several ? ticked : choice.bin)" />
        <UButton v-else-if="choice.action === 'binThis'" :label="ticked.length ? `Move this and ${plural(ticked.length, 'other copy', 'other copies')} to the bin` : 'Move this one to the bin'" :loading="busy" :disabled="tooMany" class="max-w-full text-left" :ui="{ label: 'text-clip whitespace-normal' }" @click="binThis(choice.keep, ticked)" />
        <UButton :label="several ? 'This one is different' : 'They are different'" color="neutral" variant="outline" :loading="busy" @click="different(copies)" />
      </div>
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
      <ClaimForm :view="view" :code="start.code" :for-whom="start.claimant" :for-child-id="start.childId" :amount-sen="result?.premiums.length || item.claims.length ? null : form.totalSen" :document-ids="[item.id]" @done="emit('close')" />
    </div>

    <template v-else>
      <UButton v-if="readingOn" label="Read the details for me" icon="i-lucide-scan-text" color="neutral" variant="outline" block :loading="reader.busy.value" @click="read" />
      <section v-if="item.pay && payRows.length" class="text-sm" aria-live="polite">
        <h3 class="font-medium text-highlighted">{{ payWhat(item.pay, null) }}</h3>
        <p v-if="item.pay.employer && item.pay.employer !== item.vendor" class="text-muted">{{ item.pay.employer }}</p>
        <dl class="mt-1 space-y-1">
          <div v-for="line in payRows" :key="line.name" class="flex justify-between gap-3"><dt class="min-w-0 text-muted">{{ line.name }}</dt><dd class="shrink-0 tabular-nums text-highlighted">{{ line.amount }}</dd></div>
        </dl>
        <p class="mt-2 text-muted">{{ item.pay.typed ? 'Typed by you.' : 'Read from the document.' }} {{ item.pay.form === 'payslip' ? 'Nothing counts until you use the payslip totals on the Income page.' : 'Nothing is added to your income from here.' }}</p>
      </section>
      <NuxtLink v-for="job in payJobs" :key="job.id" :to="{ path: '/income', hash: '#income-' + job.id }" class="flex min-h-11 items-center justify-between gap-2 font-medium text-primary">
        <span class="min-w-0 wrap-anywhere">View job · {{ job.name }}</span>
        <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0" />
      </NuxtLink>
      <section v-if="statement && saysSomething(statement)" class="space-y-3 border-b border-default pb-4" aria-live="polite">
        <h3 class="text-sm font-medium text-default">Premium statement</h3>
        <StatementLines :statement="statement" />
      </section>
      <section v-if="unfiled.length || checks.length" class="space-y-2 text-sm" aria-live="polite">
        <h3 class="font-medium text-highlighted">{{ unfiled.length ? 'What was found' : 'Before you confirm' }}</h3>
        <p v-for="line in checks" :key="line" class="text-muted">{{ line }}</p>
        <div v-for="(line, i) in unfiled" :key="i">
          <p class="text-highlighted">Not counted: {{ line.label }}{{ line.amountSen === null ? '' : `, ${rm(line.amountSen)}` }}</p>
          <p class="text-muted">{{ line.reason }} {{ line.ask }}</p>
        </div>
      </section>
      <form ref="fields" class="space-y-4" @submit.prevent="act(save, 'Saved')">
        <UFormField label="What is it?">
          <URadioGroup v-model="form.kind" orientation="horizontal" :ui="{ fieldset: 'flex-wrap gap-y-2' }" :items="[{ label: 'Receipt', value: 'receipt' }, { label: 'Income', value: 'income' }, { label: 'Tax payment', value: 'tax' }, { label: 'Money received', value: 'transfer' }, { label: 'Other', value: 'other' }]" />
        </UFormField>
        <p v-if="form.kind === 'tax'" class="text-sm text-muted">Proof of tax paid, never a relief.</p>
        <p v-else-if="form.kind === 'transfer'" class="text-sm text-muted">A notice that money reached your bank account. It is not income until you say so.</p>
        <UFormField label="From"><UInput v-model="form.vendor" class="w-full" maxlength="120" placeholder="Shop, clinic or employer" /></UFormField>
        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField label="Date on it"><UInput v-model="form.documentDate" type="date" class="w-full" /></UFormField>
          <UFormField label="Total"><MoneyInput v-model="form.totalSen" /></UFormField>
        </div>
        <UFormField v-if="years.length > 1" label="Tax year"><USelect v-model="form.year" :items="years.map(y => ({ label: String(y), value: y }))" class="w-full" /></UFormField>
        <UFormField v-if="people.length > 1" label="Whose is it" :help="owner !== view.person.id ? 'Moving it takes it off the claims and income it is proof for here.' : undefined">
          <USelect v-model="owner" :items="people.map(p => ({ label: p.name, value: p.id }))" class="w-full" />
        </UFormField>
        <UButton type="submit" label="Save details" :color="primary === 'save' ? 'primary' : 'neutral'" :variant="primary === 'save' ? 'solid' : 'outline'" :loading="busy" />
      </form>

      <section v-if="relief" class="space-y-3 border-t border-default pt-4">
        <h3 class="text-sm font-medium text-default">Tax relief</h3>
        <div v-if="relief.confirmed.length" class="divide-y divide-default">
          <div v-for="line in relief.confirmed" :key="line.id" class="flex items-start gap-1">
            <ClaimLine v-if="line.claim" class="min-w-0 grow" :claim="line.claim" :summary="line.label" :counts="line.counts" :why="line.why" :view="view" :open-document="item.id" />
            <p v-else class="min-w-0 grow py-2 font-medium text-highlighted [overflow-wrap:anywhere]">{{ line.label }}</p>
            <UButton icon="i-lucide-x" color="neutral" variant="ghost" class="mt-1 size-11 shrink-0 justify-center" :loading="busy" :aria-label="`Remove as proof for ${line.claim?.name ?? line.label}`" @click="removeProof({ claimId: line.id }, line.claim?.name ?? 'this claim')" />
          </div>
        </div>
        <p v-else-if="!relief.waiting.length" class="font-medium text-highlighted">Not used for a relief yet</p>
        <template v-if="relief.first">
          <p v-if="habit && item.issuer" class="text-sm text-muted [overflow-wrap:anywhere]">Other {{ item.issuer.name }} bills are under {{ habit.name }}</p>
          <UButton label="Claim a relief with this" :variant="primary === 'claim' ? 'solid' : 'outline'" :loading="busy" @click="claimIt" />
        </template>
        <div v-if="relief.waiting.length">
          <SuggestedClaims :view="view" :ids="relief.waiting.map(line => line.id)" :open-document="item.id" :quiet="primary !== 'confirm'" compact />
          <!-- One filed under another year is confirmed in that year. -->
          <template v-for="line in relief.waiting" :key="line.id">
            <p v-if="!line.claim" class="py-2 text-highlighted [overflow-wrap:anywhere]">Suggested: {{ line.name }}</p>
          </template>
        </div>
        <details v-if="relief.more" class="group space-y-3 text-sm">
          <summary class="-mx-2 flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-md px-2 font-medium text-default hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
            <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-muted transition-transform group-open:rotate-90" />More
          </summary>
          <div v-if="relief.another" class="flex flex-wrap items-center justify-between gap-2">
            <span class="min-w-0 font-medium">Covers another relief?</span>
            <UButton label="Add a claim" color="neutral" variant="outline" :loading="busy" @click="claimIt" />
          </div>
          <div v-if="relief.choices.length" class="flex flex-wrap items-end gap-2">
            <UFormField label="Proof for a claim you already entered" class="min-w-0 grow basis-56">
              <USelect v-model="claimId" :items="relief.choices.map(c => ({ label: claimLabel(c), value: c.id }))" class="w-full" placeholder="Choose a claim" />
            </UFormField>
            <UButton label="Use as proof" color="neutral" variant="outline" :disabled="!claimId" :loading="busy" @click="claimId && useAsProof({ claimId })" />
          </div>
        </details>
      </section>
      <section v-if="item.transfer" class="space-y-3 border-t border-default pt-4">
        <h3 class="text-sm font-medium text-default">Money received</h3>
        <p v-if="item.transfer.reference || item.transfer.accountLast4" class="text-sm wrap-anywhere text-muted">{{ [item.transfer.reference ? `Reference ${item.transfer.reference}` : '', item.transfer.accountLast4 ? `to account •••• ${item.transfer.accountLast4}` : ''].filter(Boolean).join(' · ') }}</p>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="min-w-0 font-medium text-highlighted [overflow-wrap:anywhere]">{{ item.transfer.what ? answerWords({ what: item.transfer.what, sourceId: item.transfer.sourceId, sourceName: null }, view.sources) : 'Not counted. Nobody has said what this money is.' }}</p>
          <UButton :to="{ path: '/income', hash: '#received' }" :label="item.transfer.what ? 'Change' : 'Say what it is'" color="neutral" variant="outline" />
        </div>
      </section>
      <section v-if="income" class="space-y-3 border-t border-default pt-4">
        <h3 class="text-sm font-medium text-default">Income</h3>
        <ul v-if="income.supports.length" class="divide-y divide-default">
          <li v-for="s in income.supports" :key="s.event?.id ?? s.sourceId" class="flex items-start gap-1">
            <p class="min-w-0 grow py-2 font-medium text-highlighted wrap-anywhere">
              Proof for <NuxtLink :to="{ path: '/income', hash: `#income-${s.sourceId}` }" class="underline decoration-muted underline-offset-4 hover:decoration-inherit">{{ s.sourceName }}</NuxtLink><template v-if="s.event"> · {{ supportFigure(s) }}</template>
              <span v-if="s.added" class="block text-sm font-normal text-muted">Removing this also removes the {{ rm(s.event?.amountSen ?? 0) }} payment it added.</span>
              <span v-else-if="s.auto" class="block text-sm font-normal text-muted">Linked automatically</span>
            </p>
            <UButton icon="i-lucide-x" color="neutral" variant="ghost" class="mt-0.5 size-11 shrink-0 justify-center" :loading="busy" :aria-label="`Remove as proof for ${supportName(s)}`" @click="removeProof(supportTarget(s), supportName(s), s.added ? `The ${rm(s.event?.amountSen ?? 0)} payment it added was removed too.` : '')" />
          </li>
        </ul>
        <div v-if="!income.supports.length && !incomeChoices.length" class="flex flex-wrap items-center justify-between gap-2">
          <p class="min-w-0 font-medium text-highlighted">No income entered yet</p>
          <UButton to="/income" label="Add income" color="neutral" variant="outline" />
        </div>
        <div v-if="incomeChoices.length" class="flex flex-wrap items-end gap-2">
          <UFormField :label="income.moves ? 'Belongs to another income?' : 'Proof for income you already entered'" class="min-w-0 grow basis-56">
            <USelect v-model="sourceId" :items="incomeChoices" class="w-full" :placeholder="income.figures.length ? 'Choose income or a payment' : 'Choose income'" />
          </UFormField>
          <UButton :label="income.moves ? 'Move it there' : 'Use as proof'" color="neutral" variant="outline" :disabled="!chosenTarget" :loading="busy" @click="chosenTarget && useAsProof(chosenTarget)" />
        </div>
      </section>
      <USeparator />
      <div class="flex flex-wrap justify-between gap-2">
        <UButton :to="`${file}?download=1`" external label="Download original" icon="i-lucide-download" color="neutral" variant="ghost" />
        <UButton label="Move to bin" icon="i-lucide-trash-2" color="error" variant="ghost" @click="bin" />
      </div>
    </template>
  </div>
</template>
