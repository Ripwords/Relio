<script setup lang="ts">
import type { DocumentItem } from '~~/server/services/documents'
import { payIn } from '~~/shared/pay'

useHead({ title: 'Records · Relio' })
const route = useRoute()
const scope = await useScope()
const { view } = await useYear(scope)
if (!scope.person.value) await navigateTo('/')
const { data: settings } = await useFetch('/api/settings', { key: 'settings' })

const show = ref<'all' | 'documents' | 'income'>('all')
const typed = ref('')
const search = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
watch(typed, (text) => { clearTimeout(timer); timer = setTimeout(() => { search.value = text.trim() }, 250) })
const binned = ref(false)

const request = useRequestFetch()
const query = computed(() => ({
  person: scope.person.value?.id, ...(search.value ? { search: search.value } : { year: scope.year.value }), ...(binned.value ? { binned: 1, year: undefined } : {}),
}))
const { data: documents } = await useAsyncData('documents', async () => scope.person.value ? request<DocumentItem[]>('/api/documents', { query: query.value }) : [], { watch: [query] })

const openId = computed(() => typeof route.query.document === 'string' ? route.query.document : null)
const opened = computed(() => documents.value?.find(d => d.id === openId.value))
const open = (id: string | null) => navigateTo({ path: '/records', query: id ? { document: id } : {} }, { replace: id === null })

interface Entry { key: string, date: string, title: string, detail: string, amountSen: number | null, /** What the amount is, when it is not simply the total on the document. */ amountOf?: string, icon: string, go: () => unknown }
const entries = computed<Entry[]>(() => {
  const list: Entry[] = []
  if (show.value !== 'income') {
    for (const d of documents.value ?? []) {
      const used = [...new Set([...d.claims.map(c => view.value?.claims.find(v => v.id === c.id)?.name), ...d.sources.map(s => s.name)])].filter(Boolean).join(', ')
      const status = d.damaged ? 'File damaged' : used || (d.kind === 'other' || d.claims.length ? '' : 'Not used yet')
      // The total on a payslip is what reached the bank, so the amount shown is the pay before anything was taken off.
      const gross = d.pay?.grossSen ?? null
      list.push({
        key: d.id, date: d.documentDate ?? d.receivedOn, title: d.vendor ?? d.pay?.employer ?? d.fileName,
        ...(gross === null ? { amountSen: d.totalSen } : { amountSen: gross, amountOf: 'gross pay' }),
        detail: d.pay && !d.damaged ? [payWhat(d.pay, d.documentDate ?? d.receivedOn), ...payFigures(d.pay), status].filter(Boolean).join(' · ') : status,
        icon: d.damaged ? 'i-lucide-file-warning' : d.mime === 'application/pdf' ? 'i-lucide-file-text' : 'i-lucide-image', go: () => { if (d.year !== scope.year.value) scope.year.value = d.year; return open(d.id) },
      })
    }
  }
  if (show.value !== 'documents' && !binned.value) {
    const wanted = search.value.toLowerCase()
    for (const s of view.value?.sources ?? []) {
      const matches = (text: string): boolean => text.toLowerCase().includes(wanted)
      const named = matches(s.name)
      const go = () => navigateTo({ path: '/income', hash: `#income-${s.id}` })
      const inYear = (date: string): boolean => date.startsWith(String(view.value?.year))
      // The rows below already hold these amounts, so a yearly total beside them would look like more money.
      const pay = view.value && s.kind === 'job' ? payIn(view.value.year, s)[0]?.line.monthlySen : undefined
      const started = inYear(s.startDate) ? 'Started' : 'Continued from last year'
      if (named && s.entriesSen === null) list.push({ key: s.id, date: inYear(s.startDate) ? s.startDate : `${view.value?.year}-01-01`, title: s.name, detail: pay === undefined ? started : `${started}, monthly pay`, amountSen: pay ?? (s.basis === 'unknown' ? null : s.sen), icon: s.kind === 'job' ? 'i-lucide-briefcase' : 'i-lucide-coins', go })
      for (const e of s.events) {
        if ((e.kind === 'rate' && e.date === s.startDate) || !(named || matches(e.label ?? ''))) continue
        const { label, icon } = incomeEvent[e.kind]
        list.push({ key: e.id, date: e.date, title: s.name, detail: e.label ? `${label}, ${e.label}` : label, amountSen: e.kind === 'cost' ? -e.amountSen : e.amountSen, icon, go })
      }
      if (named && s.endDate && inYear(s.endDate)) list.push({ key: `${s.id}-end`, date: s.endDate, title: s.name, detail: 'Ended', amountSen: null, icon: 'i-lucide-log-out', go })
    }
  }
  return list.sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0)
})
const months = computed(() => {
  const groups: { label: string, entries: Entry[] }[] = []
  for (const entry of entries.value) {
    const label = month(entry.date)
    const last = groups.at(-1)
    if (last?.label === label) last.entries.push(entry)
    else groups.push({ label, entries: [entry] })
  }
  return groups
})
const untouched = computed(() => !typed.value && show.value === 'all' && !binned.value && !entries.value.length)
</script>

<template>
  <div v-if="view" class="space-y-5">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-semibold text-highlighted">{{ binned ? 'Bin' : 'Records' }}</h1>
      <ScopeBar v-if="!binned" :scope="scope" />
      <UButton v-else label="Back to records" color="neutral" variant="outline" @click="binned = false" />
    </div>
    <div v-if="!untouched && !binned" class="flex flex-wrap gap-2">
      <UInput v-model="typed" icon="i-lucide-search" placeholder="Search every year" aria-label="Search every year" class="min-w-40 grow" type="search" />
      <USelect v-model="show" aria-label="Show" :items="[{ label: 'Everything', value: 'all' }, { label: 'Documents', value: 'documents' }, { label: 'Income', value: 'income' }]" />
    </div>
    <div v-if="untouched" class="space-y-4 py-10 text-center">
      <p class="text-muted">Nothing for {{ view.year }} yet.</p>
      <UButton to="/add" label="Add a document or income" />
    </div>
    <p v-else-if="!entries.length" class="py-10 text-center text-muted">{{ binned ? 'The bin is empty.' : 'Nothing found.' }}</p>
    <section v-for="group in months" :key="group.label">
      <h2 class="text-sm font-medium text-muted">{{ group.label }}</h2>
      <ul class="divide-y divide-default">
        <li v-for="entry in group.entries" :key="entry.key">
          <button type="button" class="flex min-h-14 w-full items-center gap-3 py-2 text-left" @click="entry.go()">
            <UIcon :name="entry.icon" class="size-5 shrink-0 text-muted" />
            <span class="min-w-0 grow"><span class="block truncate text-highlighted">{{ entry.title }}</span><span class="block text-sm text-muted">{{ day(entry.date) }}<template v-if="entry.detail">, {{ entry.detail }}</template></span></span>
            <span v-if="entry.amountSen !== null" class="shrink-0 text-right tabular-nums">{{ rm(entry.amountSen) }}<span v-if="entry.amountOf" class="block text-sm text-muted">{{ entry.amountOf }}</span></span>
          </button>
        </li>
      </ul>
    </section>
    <UButton v-if="!binned && !untouched" label="Open the bin" color="neutral" variant="link" class="px-0" @click="binned = true; typed = ''; search = ''" />

    <USlideover :open="!!opened" :title="opened?.vendor ?? opened?.fileName" :description="opened ? `Added ${day(opened.receivedOn)}` : undefined" @update:open="(o: boolean) => { if (!o) open(null) }">
      <template #body><DocumentPanel v-if="opened" :key="opened.id" :item="opened" :view="view" :years="scope.person.value?.years ?? []" :reading-on="!!settings?.reader" @moved="(year: number) => { scope.year.value = year }" @close="open(null)" /></template>
    </USlideover>
  </div>
</template>
