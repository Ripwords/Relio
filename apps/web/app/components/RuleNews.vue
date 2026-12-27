<script setup lang="ts">
const { data: rules } = useFetch('/api/rules', { key: 'rules' })
const { data: settings } = useFetch('/api/settings', { key: 'settings' })
const { act, busy } = useAct()
const confirm = useConfirm()
const { reading, read } = useRuleReading()
const BUDGET = 'https://www.hasil.gov.my/en/perundangan/bajet/'
const labels = { failed: 'Failed', refused: 'Access refused', ok: 'Read', running: 'Checking', confirmed: 'Already law' }
const shown = ref(5)
const dismissed = ref<string[]>([])
const visible = computed(() => rules.value?.notices.slice(0, shown.value) ?? [])
const waiting = computed(() => rules.value?.sources.every(s => !s.attempted && !s.stale))
const overdue = computed(() => rules.value?.sources.some(s => s.stale))
const problem = ref<{ id: string, text: string } | null>(null)
const timestamp = (iso: string) => new Date(iso).toLocaleString('en-MY', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur',
})
const parts = (text: string) => text.split(/(\bRM\s*\d[\d,]*(?:\.\d+)?|\b\d{1,3}(?:[ ,]\d{3})+(?:\.\d+)?)/gi)

async function decide(year: number, token: string, undo: boolean) {
  if (!undo && !await confirm(`Treat ${year} as law?`, `Confirm you checked the gazetted Act, its dates, all limits and rates for ${year}. This lets you mark the year as filed after it ends. No figure changes.`, 'Confirm')) return
  await act(() => send('/api/rules/law', 'POST', { year, token, confirm: !undo }))
}
async function dismiss(ids: string[], undo = false) {
  if (await act(() => send('/api/rules/notices', 'POST', { ids, dismiss: !undo }))) dismissed.value = undo ? [] : ids
}
async function draft(id: string) {
  problem.value = null
  const text = await read({ noticeId: id })
  if (text) problem.value = { id, text }
}
</script>

<template>
  <section v-if="rules" id="news" class="scroll-mt-6 space-y-4 text-sm wrap-anywhere">
    <h2 class="text-lg font-medium text-highlighted">News</h2>
    <div v-for="r in rules.reviews" :key="r.year" class="space-y-3" :class="{ notice: !r.confirmed }">
      <h3 class="text-base font-medium text-highlighted">
        {{ r.confirmed ? `You confirmed the ${r.year} rules` : `Act found · ${r.year} is provisional` }}
      </h3>
      <p v-if="r.reverted && !r.confirmed">Relio previously marked this year as law. The stricter check could not confirm it, so it is provisional again.</p>
      <a :href="r.url" target="_blank" rel="noopener noreferrer" class="inline-block py-1 underline underline-offset-4">Open the Act on the official site</a>
      <template v-if="!r.confirmed">
        <p>Check the gazetted Act and the year each figure starts before confirming.</p>
        <details v-if="r.verified.length">
          <summary class="cursor-pointer font-medium">Verified ({{ r.verified.length }})</summary>
          <ul class="list-disc space-y-1 pl-5"><li v-for="item in r.verified" :key="item">{{ item }}</li></ul>
        </details>
        <details open>
          <summary class="cursor-pointer font-medium">Still to check ({{ r.missing.length }})</summary>
          <ul class="mt-1 list-disc space-y-1 pl-5"><li v-for="item in r.missing" :key="item">{{ item }}</li></ul>
        </details>
        <div class="flex flex-wrap items-center gap-2">
          <UButton class="whitespace-normal text-left" :disabled="busy" @click="decide(r.year, r.token, false)">Confirm these figures are in the Act</UButton>
          <UButton color="neutral" variant="outline" :to="`/rules/update?year=${r.year}`">Draft a correction</UButton>
        </div>
      </template>
      <UButton v-else color="neutral" variant="outline" :disabled="busy" @click="decide(r.year, r.token, true)">Undo confirmation</UButton>
    </div>

    <div v-if="rules.problem" class="notice space-y-2">
      <h3 class="font-medium">The relief page could not be read reliably</h3>
      <p>{{ rules.problem.reason }} Drafting from this page is paused until a reliable check.</p>
      <a :href="rules.problem.url" target="_blank" rel="noopener noreferrer" class="underline">Check LHDN’s table of reliefs</a>
    </div>
    <template v-for="y in rules.law.years" :key="y.year">
      <p v-if="y.law?.gazettedOn" class="text-muted">
        {{ y.year }} rules became law on {{ day(y.law.gazettedOn) }}
        (<a :href="y.law.url" target="_blank" rel="noopener noreferrer" class="underline">{{ y.act }}, Act {{ y.law.number }}</a>).
      </p>
      <p v-else-if="!rules.reviews.some(r => r.year === y.year)" :class="rules.law.watch?.blind ? 'notice' : 'text-muted'">
        {{ lawWaiting(y.year, y.act, rules.law.watch).before }}<a :href="BUDGET" target="_blank" rel="noopener noreferrer" class="underline">LHDN’s Budget page</a>{{ lawWaiting(y.year, y.act, rules.law.watch).after }}
      </p>
    </template>
    <div v-if="rules.lhdn.due && !rules.problem" class="flex flex-wrap items-center gap-2">
      <a href="https://www.hasil.gov.my/en/individu/pelepasan-cukai/" target="_blank" rel="noopener noreferrer" class="underline">Check LHDN’s reliefs this month</a>
      <UButton label="I’ve checked" color="neutral" variant="outline" @click="act(() => send('/api/rules/lhdn-checked', 'POST'), 'Noted')" />
    </div>

    <div>
      <h3 class="font-medium text-highlighted">Weekly checks</h3>
      <p v-if="waiting" class="mt-1 text-muted">First check pending. Relio checks LHDN and the Ministry of Finance every Monday.</p>
      <p v-else-if="overdue" class="my-2 text-warning">Open the overdue pages to check them yourself.</p>
      <ul v-if="!waiting" class="divide-y divide-default">
        <li v-for="s in rules.sources" :key="s.key" class="py-2 sm:grid sm:grid-cols-[12rem_1fr]">
          <a :href="s.url" target="_blank" rel="noopener noreferrer" class="inline-block py-1 underline underline-offset-4 sm:self-start sm:py-0">{{ s.name }}</a>
          <div>
            <p v-if="s.stale" class="font-medium text-warning">Overdue · no reading in 30 days</p>
            <p v-if="s.outcome === 'confirmed'">No provisional year to check</p>
            <p v-else-if="s.outcome && s.attempted">{{ labels[s.outcome] }} · {{ timestamp(s.attempted) }}</p>
            <p v-else>First check pending</p>
            <p v-if="s.succeeded && s.outcome !== 'ok'" class="text-muted">Last read {{ timestamp(s.succeeded) }}</p>
          </div>
        </li>
      </ul>
    </div>

    <div v-if="dismissed.length" class="flex items-center gap-2">
      {{ dismissed.length }} dismissed
      <UButton color="neutral" variant="outline" @click="dismiss(dismissed, true)">Undo dismissal</UButton>
    </div>
    <div v-if="visible.length">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="font-medium text-highlighted">{{ plural(rules.notices.length, 'publication') }} to review</h3>
        <UButton v-if="visible.length > 1" color="neutral" variant="ghost" :disabled="busy" @click="dismiss(visible.slice(0, 500).map(n => n.id))">Dismiss {{ Math.min(500, visible.length) }} shown</UButton>
      </div>
      <ul class="divide-y divide-default">
        <li v-for="n in visible" :key="n.id" class="space-y-2 py-3">
          <a :href="n.url" target="_blank" rel="noopener noreferrer" class="font-medium underline">{{ n.changes.length ? n.title.split(':')[0] : n.title }}</a>
          <template v-for="(change, index) in n.changes" :key="index">
            <template v-for="side in (['before', 'after'] as const)" :key="side">
              <p v-if="change[side]">
                <strong>{{ side === 'before' ? 'Before' : 'Now' }}</strong> ·
                <template v-for="(part, i) in parts(change[side].name)" :key="i"><mark v-if="i % 2" class="bg-warning/20 font-medium text-highlighted">{{ part }}</mark><template v-else>{{ part }}</template></template>
                · <strong>{{ change[side].amount }}</strong>
              </p>
            </template>
          </template>
          <div class="-ml-2.5 flex flex-wrap items-center gap-1">
            <UButton v-if="n.canDraft && settings?.reader" label="Draft the change" color="neutral" variant="ghost" :disabled="reading !== null" @click="draft(n.id)" />
            <UButton label="Dismiss" color="neutral" variant="ghost" :disabled="busy" :aria-label="`Dismiss ${n.title}`" @click="dismiss([n.id])" />
          </div>
          <p v-if="problem?.id === n.id" class="text-error" role="alert">{{ problem.text }}</p>
        </li>
      </ul>
      <UButton v-if="visible.length < rules.notices.length" color="neutral" variant="outline" @click="shown += 25">Show more</UButton>
    </div>
    <p v-else-if="!rules.problem && !rules.reviews.length" class="text-muted">No new publications to review.</p>
  </section>
</template>
