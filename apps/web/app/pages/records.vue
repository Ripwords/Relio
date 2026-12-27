<script setup lang="ts">
import { FetchError } from 'ofetch'
import type { DocumentFound, DocumentItem } from '~~/server/services/documents'
import type { NamedHabit, RepeatResult } from '~~/server/services/repeat-bills'
import { payIn } from '~~/shared/pay'
import { habitFor, reliefFull, repeatOffer } from '~~/shared/repeat-bills'
import { activeTab, besideCopies, byMonth, filterRecords, monthIn, NO_RELIEF, reliefChips, tabChips, tabCounts, type RecordTab } from '~~/shared/records'

useHead({ title: 'Records · Relio' })
const route = useRoute()
const scope = await useScope()
const { view } = await useYear(scope)
if (!scope.person.value) await navigateTo('/')
const { data: settings } = await useFetch('/api/settings', { key: 'settings' })

const typed = ref('')
const search = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
watch(typed, (text) => { clearTimeout(timer); timer = setTimeout(() => { search.value = text.trim() }, 250) })
const binned = ref(false)

const request = useRequestFetch()
const query = computed(() => ({
  person: scope.person.value?.id, ...(search.value ? { search: search.value } : { year: scope.year.value }), ...(binned.value ? { binned: 1, year: undefined } : {}),
}))
const { data: documents, status: documentStatus } = await useAsyncData('documents', async () => scope.person.value ? request<DocumentItem[]>('/api/documents', { query: query.value }) : [], { watch: [query] })

/** The chip the person pressed, or the one a link from Home asked for. Until then the page opens on what needs them. */
const picked = ref<RecordTab | null>(route.query.show === 'payslips' ? 'payslips' : route.query.show === 'transfers' ? 'transfers' : route.query.show === 'needs' ? 'needs' : null)
const pickedRelief = ref<string | null>(null)
const pickedMonth = ref<number | null>(null)
// A search looks through every year, so it starts from everything it found. Another year or person starts afresh.
watch([search, () => scope.person.value?.id, scope.year], () => { picked.value = search.value ? 'all' : null; pickedRelief.value = null; pickedMonth.value = null })
const counts = computed(() => tabCounts(documents.value ?? []))
const tab = computed(() => binned.value ? 'all' : activeTab(picked.value, counts.value))
const tabs = computed(() => tabChips(counts.value, tab.value))
const reliefs = computed(() => tab.value === 'receipts' ? reliefChips(documents.value ?? []) : [])
const relief = computed(() => reliefs.value.some(c => c.value === pickedRelief.value) ? pickedRelief.value : null)
function showAll(): void {
  picked.value = 'all'
  pickedRelief.value = null
}
/** What the receipts of each month add up to, for the relief chosen. */
const spending = computed(() => byMonth(documents.value ?? [], scope.year.value, relief.value))
/** Shown where receipts are listed, once there are enough of them to compare. A search finds documents from every year, which months cannot hold. */
const charted = computed(() => !binned.value && !search.value && ['needs', 'all', 'receipts'].includes(tab.value)
  && byMonth(documents.value ?? [], scope.year.value, null).reduce((n, m) => n + m.receipts, 0) >= 3 && spending.value.some(m => m.receipts > 0))
const monthShown = computed(() => charted.value ? pickedMonth.value : null)
const reliefName = computed(() => reliefs.value.find(c => c.value === relief.value && c.value !== NO_RELIEF)?.label ?? null)
const nothing: Record<RecordTab, string> = { needs: 'Nothing needs you', all: 'Nothing', receipts: 'No receipts', payslips: 'No payslips', transfers: 'No money received', tax: 'No tax payments', other: 'No other documents' }

const openId = computed(() => typeof route.query.document === 'string' ? route.query.document : null)
const opened = computed(() => documents.value?.find(d => d.id === openId.value))
const open = (id: string | null) => navigateTo({ path: '/records', query: id ? { document: id } : {} }, { replace: id === null })
/** The document that was last open. One that then leaves the list, such as one just restored from the bin, closes and moves nothing. */
const seen = ref<string | null>(null)
watch(openId, () => { seen.value = null })
watch(opened, (d) => { if (d) seen.value = d.id }, { immediate: true })
/**
 * A link can ask for a document of another year or person, one a search left out, or one in the bin. Where it is has to be looked up,
 * and again whenever the list changes while it is still not in it, so what is said about it is never out of date.
 */
const unlisted = computed(() => openId.value && documents.value && !opened.value && seen.value !== openId.value ? openId.value : null)
const { data: looked, error: lookFailed, refresh: lookAgain } = await useAsyncData('document-place', async (): Promise<Looked | null> => {
  const id = unlisted.value
  if (!id) return null
  try {
    return { id, found: await $fetch<DocumentFound>(`/api/documents/${id}`) }
  }
  catch (error) {
    // An address that names no document is one that is gone, however it is malformed.
    if (error instanceof FetchError && noSuchDocument(error.statusCode)) return { id, found: null }
    throw error
  }
}, { watch: [unlisted, documents], server: false })
const step = computed(() => openStep(openId.value, documents.value, looked.value ?? null, {
  personId: scope.person.value?.id ?? '', year: scope.year.value, searching: !!search.value, binned: binned.value, seen: seen.value === openId.value,
}))
function leaveSearch(): void {
  clearTimeout(timer)
  typed.value = ''
  search.value = ''
}
const toast = useToast()
// The page goes to where the document is filed, so every link to a document opens it.
if (import.meta.client) {
  watch(step, (to) => {
    if (to.do !== 'go') return
    // Whose records are open also decides where the next thing added is filed, so a change of person is said.
    const notice = personNotice(to, scope.person.value?.id, scope.people.value)
    if (notice) toast.add({ id: 'records-person', title: notice, description: 'The document you opened is filed there.', icon: 'i-lucide-user-round', color: 'neutral', duration: 10_000 })
    if (to.personId !== scope.person.value?.id) scope.choosePerson(to.personId)
    if (to.leaveBin) binned.value = false
    if (to.clearSearch) leaveSearch()
    scope.year.value = to.year
  }, { immediate: true })
}
function showBin(personId?: string): void {
  if (personId && personId !== scope.person.value?.id) scope.choosePerson(personId)
  binned.value = true
  leaveSearch()
}
/** Why the document asked for is not open, with what to do about it. */
const cannotOpen = computed(() => {
  const to = step.value
  if (to.do === 'say' && to.what === 'binned') {
    const whose = to.personId === scope.person.value?.id ? null : scope.people.value.find(p => p.id === to.personId)?.name
    return { text: whose ? `This document is in the bin, in ${whose}\u2019s records.` : 'This document is in the bin.', button: 'Open the bin', act: () => showBin(to.personId) }
  }
  if (to.do === 'say') return { text: 'This document was removed.', button: 'Close', act: () => open(null) }
  if (unlisted.value && lookFailed.value) return { text: `This document could not be opened. ${problemOf(lookFailed.value)}`, button: 'Try again', act: () => lookAgain() }
  return null
})

/** Every other copy of the open document's bill, as the server lists them for it, so the notice names and settles the same copies the list counts. One can be filed under another year, or left out by a search, so it is not always listed. */
const copyIds = computed(() => opened.value?.duplicateOf ?? [])
const notListed = computed(() => copyIds.value.filter(id => !documents.value?.some(d => d.id === id)))
const { data: fetched } = await useAsyncData('document-copies', async () =>
  (await Promise.all(notListed.value.map(id => request<DocumentFound>(`/api/documents/${id}`).then(found => found.item).catch(() => null)))).flatMap(d => d && !d.binnedAt ? [d] : []),
{ watch: [() => notListed.value.join(' ')] })
const copies = computed(() => copyIds.value.flatMap(id => documents.value?.find(d => d.id === id) ?? fetched.value?.find(d => d.id === id) ?? []))
/** A listed copy brings its year with it at once. Any other is found by the page as it opens. */
function openCopy(id: string): unknown {
  const year = documents.value?.find(d => d.id === id)?.year
  if (year !== undefined && year !== scope.year.value) scope.year.value = year
  return open(id)
}

interface Entry extends RecordLine {
  key: string
  date: string
  added?: boolean
  go: () => unknown
  /** Listed straight under another copy of the same bill. */
  follows?: boolean
}
const listed = computed<Entry[]>(() => filterRecords(documents.value ?? [], tab.value, relief.value).map(d => ({
  ...recordLine(d), key: d.id, added: !d.documentDate, date: d.documentDate ?? d.receivedOn, go: () => { if (d.year !== scope.year.value) scope.year.value = d.year; return open(d.id) },
})))
/** Pay changes, bonuses and the like. They are not documents, so they are under All only. */
const income = computed<Entry[]>(() => {
  const list: Entry[] = []
  if (binned.value) return list
  const wanted = search.value.toLowerCase()
  for (const s of view.value?.sources ?? []) {
    const matches = (text: string): boolean => text.toLowerCase().includes(wanted)
    const named = matches(s.name)
    const go = () => navigateTo({ path: '/income', hash: `#income-${s.id}` })
    const inYear = (date: string): boolean => date.startsWith(String(view.value?.year))
    const row = { title: s.name, badge: null, go }
    // The rows below already hold these amounts, so a yearly total beside them would look like more money.
    const pay = view.value && s.kind === 'job' ? payIn(view.value.year, s)[0]?.line.monthlySen : undefined
    const started = inYear(s.startDate) ? 'Started' : 'Continued from last year'
    if (named && s.entriesSen === null) list.push({ ...row, key: s.id, date: inYear(s.startDate) ? s.startDate : `${view.value?.year}-01-01`, detail: pay === undefined ? started : `${started}, monthly pay`, amountSen: pay ?? (s.basis === 'unknown' ? null : s.sen), icon: s.kind === 'job' ? 'i-lucide-briefcase' : 'i-lucide-coins' })
    for (const e of s.events) {
      if ((e.kind === 'rate' && e.date === s.startDate) || !(named || matches(e.label ?? ''))) continue
      const { label, icon } = incomeEvent[e.kind]
      list.push({ ...row, key: e.id, date: e.date, detail: e.label ? `${label}, ${e.label}` : label, amountSen: e.kind === 'cost' ? -e.amountSen : e.amountSen, icon })
    }
    if (named && s.endDate && inYear(s.endDate)) list.push({ ...row, key: `${s.id}-end`, date: s.endDate, detail: 'Ended', amountSen: null, icon: 'i-lucide-log-out' })
  }
  return list
})
const byDate = computed(() => [...listed.value, ...(tab.value === 'all' ? income.value : [])]
  .filter(e => monthShown.value === null || monthIn(e.date, scope.year.value) === monthShown.value).sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
/** The copies of one bill are listed together and asked about once, and a receipt the offer above already asks about is not asked about again. */
const entries = computed<Entry[]>(() => {
  const covered = new Set(repeats.value?.documentIds)
  return besideCopies(byDate.value, new Map((documents.value ?? []).map(d => [d.id, d.duplicateOf])), asksWhichCopy)
    .map(({ row, mark }) => ({ ...row, ...listBadge(row, mark, covered.has(row.key)), follows: !!mark?.follows }))
})
const months = computed(() => {
  const groups: { label: string, entries: Entry[] }[] = []
  for (const entry of entries.value) {
    const label = month(entry.date)
    const last = groups.at(-1)
    // A copy stays under the copy above it, even when the two are dated either side of a month's end.
    if (last && (last.label === label || entry.follows)) last.entries.push(entry)
    else groups.push({ label, entries: [entry] })
  }
  return groups
})
const filedUnder = (id: string): number | undefined => documents.value?.find(d => d.id === id)?.year
const readsPhotos = computed(() => settings.value?.reader?.readsPhotos ?? true)
const slips = useReadMany('payslips', skip => payslipsToRead(documents.value ?? [], skip, readsPhotos.value), filedUnder)
const sorting = useReadMany('documents', skip => documentsToSort(documents.value ?? [], skip, readsPhotos.value), filedUnder)
/** The pay documents a reading failed on. Each says why, with what to do about it, so none is sent again for nothing. */
const unreadable = computed(() => tab.value === 'payslips' && !binned.value && !search.value ? payslipProblems(documents.value ?? []) : [])
/** The one reading on offer, or under way. One that is running stays in view under every chip, so it can be stopped. */
const reading = computed(() => {
  const reader = settings.value?.reader
  if (!reader) return null
  const [unread, unsorted] = [slips.waiting.value.length, sorting.waiting.value.length]
  if (slips.progress.value || (!sorting.progress.value && tab.value === 'payslips' && unread)) {
    // Some were read before basic salary and the employer's number were kept: reading them again fills those in.
    const again = readBefore(documents.value ?? [], slips.waiting.value)
    const why = again === unread ? (unread === 1 ? 'It was read before basic salary was kept.' : 'They were read before basic salary was kept.')
      : again ? 'Some have no pay figures yet, and some were read before basic salary was kept.' : unread === 1 ? 'Its pay figures have not been read.' : 'Their pay figures have not been read.'
    return { run: slips, label: `Read ${plural(unread, 'payslip')}`, note: `${why} This sends ${unread === 1 ? 'it' : 'them, one at a time,'} to ${reader.name} to read the pay, basic salary, tax, EPF and SOCSO, and the employer\u2019s number.` }
  }
  if (sorting.progress.value || (tab.value === 'needs' && unsorted >= SORT_AT_LEAST)) {
    return { run: sorting, label: `Read ${unsorted} documents for me`, note: `Nobody has said what these are. This sends them, one at a time, to ${reader.name} to say what each is, who it is from and how much it is for. A relief it finds waits as a suggested claim until you confirm it.` }
  }
  return null
})
/** What each issuer's bills have always been claimed under. Asked for apart from the list, because it also looks at last year's claims. */
const { data: habits } = await useAsyncData('repeat-habits', async () => scope.person.value
  ? request<NamedHabit[]>('/api/claims/repeat', { query: { person: scope.person.value.id, year: scope.year.value } })
  : [], { watch: [() => scope.person.value?.id, scope.year] })
/** One group of repeat bills at a time, where the receipts that wait are listed. A search looks through every year, which one year's habits do not fit. */
const repeats = computed(() => !binned.value && !search.value && tab.value === 'needs' ? repeatOffer(documents.value ?? [], habits.value ?? []) : null)
const repeatsFull = computed(() => !!repeats.value && reliefFull(view.value?.confirmed.reliefs ?? [], repeats.value.habit.code))
const { act, busy } = useAct()
/** Claims the bills on offer, then says what was done, with a way back. */
async function claimRepeats(): Promise<void> {
  const [offer, personId] = [repeats.value, scope.person.value?.id]
  if (!offer || !personId) return
  const names = new Map((documents.value ?? []).map(d => [d.id, copyLine(d).name]))
  let result: RepeatResult | undefined
  const ok = await act(async () => {
    result = await send<RepeatResult>('/api/claims/repeat', 'POST', { personId, year: scope.year.value, issuer: offer.issuer.key, documentIds: offer.documentIds })
  })
  if (!ok || !result) return
  const claimIds = result.created.map(c => c.claimId)
  const id = `repeat-${Date.now()}`
  toast.add({
    id, ...repeatDone(result, documentId => names.get(documentId) ?? 'A document'), color: claimIds.length ? 'success' : 'warning', icon: claimIds.length ? 'i-lucide-check' : 'i-lucide-circle-alert', duration: 15_000,
    actions: claimIds.length
      ? [{ label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const, onClick: () => { toast.remove(id); void act(() => send('/api/claims/repeat-undo', 'POST', { personId, claimIds }), 'Put back as it was') } }]
      : [],
  })
}
const untouched = computed(() => !typed.value && !binned.value && !documents.value?.length && !income.value.length)
</script>

<template>
  <div v-if="view" class="space-y-4">
    <div class="page-head">
      <h1 class="text-xl font-semibold text-highlighted">{{ binned ? 'Bin' : 'Records' }}</h1>
      <ScopeBar v-if="!binned" :scope="scope" />
      <UButton v-else label="Back to records" color="neutral" variant="outline" @click="binned = false" />
    </div>
    <div v-if="!untouched && !binned" class="space-y-2">
      <UInput v-model="typed" icon="i-lucide-search" placeholder="Search every year" aria-label="Search every year" class="w-full" type="search" />
      <RecordChips :model-value="tab" :chips="tabs" label="Show" @update:model-value="picked = $event; pickedRelief = null" />
      <RecordChips v-if="reliefs.length" :model-value="relief" :chips="reliefs" label="Receipts by relief" @update:model-value="pickedRelief = $event === relief ? null : $event" />
    </div>
    <!-- A link to a document that cannot be opened here says why, and what to do. -->
    <div v-if="cannotOpen" class="notice flex flex-wrap items-center justify-between gap-3" role="status">
      <p class="min-w-0 text-default">{{ cannotOpen.text }}</p>
      <UButton :label="cannotOpen.button" color="neutral" variant="outline" @click="cannotOpen.act()" />
    </div>
    <MonthBars v-if="charted" v-model="pickedMonth" :months="spending" :summary="spendLine(spending, view.year, relief === NO_RELIEF ? 'unused' : reliefName)" />
    <!-- Nothing is sent to the AI service until this is pressed. -->
    <ReadManyBox v-if="reading" :label="reading.label" :note="reading.note" :progress="reading.run.progress.value" :stopping="reading.run.stopping.value" @read="reading.run.readAll()" @stop="reading.run.stop()" />
    <ReadProblems v-if="unreadable.length" :items="unreadable" :services="settings?.aiServices ?? []" :reading="!!slips.progress.value" @open="open" />
    <RepeatBillsBox v-if="repeats" :offer="repeats" :full="repeatsFull" :busy="busy" :children="view.children" @claim="claimRepeats" />
    <!-- Money received is asked about by payer, once, and not document by document. -->
    <TransferGroups v-if="tab === 'transfers' && !binned && !search && scope.person.value" :person-id="scope.person.value.id" :year="view.year" :sources="view.sources" />
    <div v-if="documentStatus === 'pending' && !documents?.length" role="status" aria-label="Loading records" class="space-y-2">
      <USkeleton v-for="n in 3" :key="n" class="h-14 w-full" />
    </div>
    <div v-else-if="untouched" class="empty-state">
      <p class="text-muted">Nothing for {{ view.year }} yet.</p>
      <UButton to="/add" label="Add a document or income" />
    </div>
    <div v-else-if="!entries.length && monthShown !== null" class="empty-state">
      <p class="text-muted">Nothing here in {{ monthName(monthShown) }} {{ view.year }}.</p>
      <UButton label="Show all months" color="neutral" variant="outline" @click="pickedMonth = null" />
    </div>
    <p v-else-if="!entries.length && (binned || (tab === 'all' && !relief))" class="empty-state">{{ binned ? 'The bin is empty.' : 'Nothing found.' }}</p>
    <div v-else-if="!entries.length" class="empty-state">
      <p class="text-muted">{{ relief ? 'No receipts under this relief' : nothing[tab] }}{{ search ? ' in what was found' : ` in ${view.year}` }}.</p>
      <UButton label="Show all" color="neutral" variant="outline" @click="showAll" />
    </div>
    <div v-if="months.length" class="panel space-y-3 py-2">
      <section v-for="group in months" :key="group.label">
        <h2 class="border-b border-default py-1 text-base font-semibold">{{ group.label }} <span class="text-sm font-normal text-muted">· {{ group.entries.length }}</span></h2>
        <ul class="divide-y divide-default">
          <li v-for="entry in group.entries" :key="entry.key">
            <button type="button" class="value-row with-action min-h-14 w-full py-2 text-left" :class="{ 'border-l-2 border-accented pl-2': entry.follows }" @click="entry.go()">
              <span class="row-title line-clamp-2" :title="entry.title">{{ entry.title }}</span>
              <span v-if="entry.amountSen !== null" class="money">
                {{ rm(entry.amountSen) }}<span v-if="entry.amountOf" class="block text-sm text-muted">{{ entry.amountOf }}</span>
              </span>
              <UIcon :name="entry.icon" class="row-end" />
              <span class="col-span-2 min-w-0 text-sm text-muted wrap-anywhere">
                <span v-if="entry.badge" class="font-medium" :class="entry.badge === 'File damaged' ? 'text-error' : 'text-warning'">{{ entry.badge }} · </span>
                <template v-if="entry.added">Added </template>{{ day(entry.date) }}<template v-if="entry.detail"> · {{ entry.detail }}</template>
              </span>
            </button>
          </li>
        </ul>
      </section>
    </div>
    <UButton v-if="!binned && !untouched" label="Open the bin" color="neutral" variant="link" class="px-0" @click="showBin()" />

    <USlideover :open="!!opened" :title="opened ? recordTitle(opened) : undefined" :description="opened ? `Added ${day(opened.receivedOn)}` : undefined" @update:open="(o: boolean) => { if (!o) open(null) }">
      <template #body><DocumentPanel v-if="opened" :key="opened.id" :item="opened" :view="view" :years="scope.person.value?.years ?? []" :reading-on="!!settings?.reader" :copies="copies" :habit="habitFor(opened, habits ?? [])" @open="openCopy" @moved="(year: number) => { scope.year.value = year }" @close="open(null)" /></template>
    </USlideover>
  </div>
</template>
