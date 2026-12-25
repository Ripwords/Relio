<script setup lang="ts">
import type { DocumentItem } from '~~/server/services/documents'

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
const editing = ref<string | null>(null)
const source = computed(() => view.value?.sources.find(s => s.id === editing.value))

interface Entry { key: string, date: string, title: string, detail: string, amountSen: number | null, icon: string, go: () => unknown }
const entries = computed<Entry[]>(() => {
  const list: Entry[] = []
  if (show.value !== 'income') {
    for (const d of documents.value ?? []) {
      const used = [...d.claims.map(c => view.value?.claims.find(v => v.id === c.id)?.name), ...d.sources.map(s => s.name)].filter(Boolean).join(', ')
      list.push({
        key: d.id, date: d.documentDate ?? d.receivedOn, title: d.vendor ?? d.fileName, amountSen: d.totalSen,
        detail: d.damaged ? 'File damaged' : used || (d.kind === 'other' || d.claims.length ? '' : 'Not used yet'),
        icon: d.damaged ? 'i-lucide-file-warning' : d.mime === 'application/pdf' ? 'i-lucide-file-text' : 'i-lucide-image', go: () => { if (d.year !== scope.year.value) scope.year.value = d.year; return open(d.id) },
      })
    }
  }
  if (show.value !== 'documents' && !binned.value) {
    const wanted = search.value.toLowerCase()
    for (const s of view.value?.sources ?? []) {
      if (wanted && !s.name.toLowerCase().includes(wanted)) continue
      const go = (): void => { editing.value = s.id }
      const inYear = (date: string): boolean => date.startsWith(String(view.value?.year))
      list.push({ key: s.id, date: inYear(s.startDate) ? s.startDate : `${view.value?.year}-01-01`, title: s.name, detail: inYear(s.startDate) ? 'Started' : 'Continued from last year', amountSen: s.basis === 'unknown' ? null : s.sen, icon: s.kind === 'job' ? 'i-lucide-briefcase' : 'i-lucide-coins', go })
      for (const e of s.events) if (inYear(e.date) && !(e.kind === 'rate' && e.date === s.startDate)) list.push({ key: e.id, date: e.date, title: s.name, detail: e.kind === 'bonus' ? 'Bonus' : 'New monthly pay', amountSen: e.amountSen, icon: e.kind === 'bonus' ? 'i-lucide-gift' : 'i-lucide-trending-up', go })
      if (s.endDate && inYear(s.endDate)) list.push({ key: `${s.id}-end`, date: s.endDate, title: s.name, detail: 'Ended', amountSen: null, icon: 'i-lucide-log-out', go })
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
            <span v-if="entry.amountSen !== null" class="shrink-0 tabular-nums">{{ rm(entry.amountSen) }}</span>
          </button>
        </li>
      </ul>
    </section>
    <UButton v-if="!binned && !untouched" label="Open the bin" color="neutral" variant="link" class="px-0" @click="binned = true; typed = ''; search = ''" />

    <USlideover :open="!!opened" :title="opened?.vendor ?? opened?.fileName" :description="opened ? `Added ${day(opened.receivedOn)}` : undefined" @update:open="(o: boolean) => { if (!o) open(null) }">
      <template #body><DocumentPanel v-if="opened" :key="opened.id" :item="opened" :view="view" :years="scope.person.value?.years ?? []" :reading-on="settings?.readingOn ?? false" @moved="(year: number) => { scope.year.value = year }" @close="open(null)" /></template>
    </USlideover>
    <UModal :open="!!source" :title="source?.name" :description="`Figures for ${view.year}`" @update:open="(o: boolean) => { if (!o) editing = null }">
      <template #body><SourceForm v-if="source" :source="source" :year="view.year" @done="editing = null" /></template>
    </UModal>
  </div>
</template>
