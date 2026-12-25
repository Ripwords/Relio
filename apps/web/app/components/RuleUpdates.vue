<script setup lang="ts">
const { data: rules } = useFetch('/api/rules', { key: 'rules' })
const { data: settings } = useFetch('/api/settings', { key: 'settings' })
const { act, busy } = useAct()
const { act: compare, busy: comparing } = useAct()
const confirm = useConfirm()

const MOF = 'https://www.mof.gov.my/portal/en'
const LHDN = 'https://www.hasil.gov.my/en/individu/pelepasan-cukai/'
const SHOWN = 5

const lhdnStatus = computed(() => {
  const lhdn = rules.value?.lhdn
  return [
    lhdn?.state && lhdn.state !== 'ok' && 'The last check did not work.',
    lhdn?.checkedOn && `Last checked ${day(lhdn.checkedOn)}.`,
    lhdn?.due && 'Please look at the table yourself.',
  ].filter(Boolean).join(' ')
})

const chosenYear = ref<number>()
const year = computed({
  get: () => chosenYear.value ?? rules.value?.years.filter(y => y <= new Date().getFullYear()).at(-1),
  set: (y) => { chosenYear.value = y },
})
const picker = useTemplateRef<HTMLInputElement>('picker')
async function add(): Promise<void> {
  const file = picker.value?.files?.[0]
  if (!file) return
  const body = new FormData()
  body.append('file', file)
  if (picker.value) picker.value.value = ''
  await compare(async () => { openId.value = (await send<{ id: string }>(`/api/rules/drafts?year=${year.value}`, 'POST', body)).id })
}

const openId = ref<string | null>(null)
const open = computed(() => rules.value?.drafts.find(d => d.id === openId.value) ?? null)
const leaveOut = ref<number[]>([])
watch(openId, () => { leaveOut.value = [] })
const include = (index: number, on: boolean | 'indeterminate'): void => {
  leaveOut.value = on === true ? leaveOut.value.filter(i => i !== index) : [...leaveOut.value, index]
}
type Draft = NonNullable<typeof open.value>
const stateOf = (d: Draft): string => d.state === 'inUse' ? 'in use' : d.state === 'approved' ? 'approved' : d.changes.length ? `${plural(d.changes.length, 'change')} to check` : 'no changes found'
async function remove(): Promise<void> {
  const d = open.value
  if (d && await confirm('Remove this comparison?', 'The tax rules stay as they are.', 'Remove') && await act(() => send(`/api/rules/drafts/${d.id}`, 'DELETE'), 'Removed')) openId.value = null
}
const copyHash = (hash: string) => act(() => navigator.clipboard.writeText(hash), 'Copied')
</script>

<template>
  <section id="rules" class="scroll-mt-6">
    <h2 class="font-medium text-highlighted">Tax rules</h2>
    <p class="mt-1 text-sm text-muted">
      Every week, Relio looks for new income tax pages from the Ministry of Finance.
      <template v-if="rules?.watch?.state === 'ok'">Last checked {{ day(rules.watch.checkedAt) }}.</template>
      <template v-else-if="rules?.watch">The last check did not work, so <a :href="MOF" target="_blank" rel="noopener noreferrer" class="underline">look yourself</a>.</template>
    </p>

    <template v-if="rules">
      <ul v-if="rules.notices.length" class="mt-2 divide-y divide-default">
        <li v-for="n in rules.notices.slice(0, SHOWN)" :key="n.id" class="flex items-center justify-between gap-3 py-2">
          <a :href="n.url" target="_blank" rel="noopener noreferrer" class="min-w-0 wrap-anywhere underline">{{ n.title }}</a>
          <UButton label="Dismiss" color="neutral" variant="ghost" class="shrink-0" :aria-label="`Dismiss ${n.title}`" @click="act(() => send(`/api/rules/notices/${n.id}/dismiss`, 'POST'))" />
        </li>
      </ul>

      <div class="mt-4 space-y-3" :class="{ 'rounded-xl bg-elevated p-4': rules.lhdn.due }">
        <p class="text-sm" :class="{ 'text-muted': !rules.lhdn.due }">
          It also compares <a :href="LHDN" target="_blank" rel="noopener noreferrer" class="underline">LHDN’s table of reliefs</a> with the week before. {{ lhdnStatus }}
        </p>
        <UButton v-if="rules.lhdn.due" label="I’ve checked" color="neutral" variant="outline" @click="act(() => send('/api/rules/lhdn-checked', 'POST'), 'Noted')" />
      </div>

      <div class="mt-6 space-y-3">
        <p v-if="!settings?.reader" class="text-sm text-muted">To compare an official PDF with the rules, turn on AI reading first.</p>
        <template v-else>
          <p class="text-sm text-muted">Found an official PDF? Its text is sent to {{ settings.reader.name }} to find changed limits and rates. You approve each one.</p>
          <div class="flex flex-wrap items-center gap-2">
            <USelect v-model="year" :items="rules.years.toReversed()" aria-label="Tax year" :disabled="comparing" class="w-24" />
            <UButton :label="comparing ? 'Comparing' : 'Add an official PDF'" icon="i-lucide-file-up" color="neutral" variant="outline" :loading="comparing" @click="picker?.click()" />
          </div>
          <p v-if="comparing" class="text-sm text-muted" role="status">This can take a few minutes. Keep this page open.</p>
          <input ref="picker" type="file" accept="application/pdf" class="hidden" aria-label="Official PDF" @change="add">
        </template>
        <ul v-if="rules.drafts.length" class="divide-y divide-default">
          <li v-for="d in rules.drafts" :key="d.id">
            <button type="button" class="flex min-h-12 w-full items-center gap-3 py-2 text-left" @click="openId = d.id">
              <span class="min-w-0 grow"><span class="block truncate">{{ d.fileName }}</span><span class="block text-sm text-muted">{{ d.year }}, {{ stateOf(d) }}</span></span>
              <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
            </button>
          </li>
        </ul>
      </div>
    </template>

    <UModal :open="open !== null" :title="`Changes for ${open?.year ?? ''}`" :description="open?.fileName" :ui="{ description: 'wrap-anywhere' }" @update:open="(o: boolean) => { if (!o) openId = null }">
      <template #body>
        <div v-if="open" class="space-y-6">
          <p v-if="!open.changes.length">No limit or rate {{ open.rejected.length ? 'could be confirmed' : 'has changed' }}. Read the PDF yourself for new reliefs or conditions.</p>
          <ul v-else class="space-y-5">
            <li v-for="(c, i) in open.changes" :key="c.code + c.field" class="flex gap-3">
              <UCheckbox v-if="open.state === 'waiting' && open.changes.length > 1" :model-value="!leaveOut.includes(i)" :aria-label="`Include ${c.name}, ${c.label}`" class="mt-0.5" @update:model-value="on => include(i, on)" />
              <div class="min-w-0">
                <p class="text-highlighted">{{ c.name }}</p>
                <p>{{ c.label[0]?.toUpperCase() }}{{ c.label.slice(1) }}: <span class="text-muted">{{ c.from }}</span> → <span class="font-medium text-highlighted">{{ c.to }}</span></p>
                <blockquote class="mt-1 border-l-2 border-default pl-3 text-sm text-muted wrap-anywhere">{{ c.quote }}</blockquote>
              </div>
            </li>
          </ul>

          <section v-if="open.rejected.length">
            <h3 class="font-medium text-highlighted">Not used</h3>
            <ul class="divide-y divide-default">
              <li v-for="(r, i) in open.rejected" :key="i" class="py-3 text-sm wrap-anywhere">
                <p class="text-default">{{ r.name }}, {{ r.label }}: {{ r.to }}</p>
                <p class="text-muted">{{ r.reason }}</p>
              </li>
            </ul>
          </section>

          <UCollapsible>
            <button type="button" class="group flex min-h-11 items-center gap-2 text-sm text-muted">
              Technical details <UIcon name="i-lucide-chevron-down" class="size-4 transition-transform group-data-[state=open]:rotate-180" />
            </button>
            <template #content>
              <dl class="space-y-3 text-sm text-muted">
                <div><dt>PDF fingerprint (SHA-256)</dt><dd class="flex items-start gap-2"><code class="min-w-0 break-all">{{ open.sha256 }}</code><UButton icon="i-lucide-copy" color="neutral" variant="ghost" aria-label="Copy fingerprint" @click="copyHash(open.sha256)" /></dd></div>
                <div v-if="open.changes.length"><dt>Rule codes</dt><dd v-for="c in open.changes" :key="c.code + c.field" class="break-all">{{ c.code }} {{ c.field }}</dd></div>
              </dl>
            </template>
          </UCollapsible>

          <p v-if="open.state === 'approved'" class="text-sm text-muted">Relio keeps using the old figures until this file is applied. The manual shows how.</p>
          <div class="flex flex-wrap justify-between gap-2">
            <UButton label="Remove" color="error" variant="ghost" @click="remove" />
            <UButton v-if="open.state === 'waiting' && open.changes.length" label="Approve" :loading="busy" :disabled="leaveOut.length === open.changes.length" @click="act(() => send(`/api/rules/drafts/${open?.id}/approve`, 'POST', { leaveOut }), 'Approved')" />
            <UButton v-else-if="open.state === 'approved'" label="Download the file" icon="i-lucide-download" :to="`/api/rules/drafts/${open.id}/file`" external download />
          </div>
        </div>
      </template>
    </UModal>
  </section>
</template>
