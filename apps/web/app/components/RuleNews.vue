<script setup lang="ts">
/** What the Ministry and LHDN have published, and when Relio last looked. */
const { data: rules } = useFetch('/api/rules', { key: 'rules' })
const { data: settings } = useFetch('/api/settings', { key: 'settings' })
const { act } = useAct()
const { reading, read } = useRuleReading()

const MOF = 'https://www.mof.gov.my/portal/en'
const LHDN = 'https://www.hasil.gov.my/en/individu/pelepasan-cukai/'
const BUDGET = 'https://www.hasil.gov.my/en/perundangan/bajet/'
const SHOWN = 5

const lhdnStatus = computed(() => {
  const lhdn = rules.value?.lhdn
  return [
    lhdn?.state && lhdn.state !== 'ok' && 'The last check did not work.',
    lhdn?.checkedOn && `Last checked ${day(lhdn.checkedOn)}.`,
    lhdn?.due && 'Please look at the table yourself.',
  ].filter(Boolean).join(' ')
})
/** How the weekly look for the Act went. Empty before the first one. */
const lawStatus = computed(() => {
  const watch = rules.value?.law.watch
  if (!watch?.state) return ''
  if (watch.state === 'ok') return watch.checkedOn ? `Last checked ${day(watch.checkedOn)}.` : ''
  return [
    'The last check did not work.',
    watch.checkedOn && `It last worked on ${day(watch.checkedOn)}.`,
    watch.blind && 'Please look at the page yourself. If the Act is listed there, updating Relio brings the confirmed rules.',
  ].filter(Boolean).join(' ')
})
const problem = ref<{ id: string, text: string } | null>(null)
async function draft(id: string, title: string): Promise<void> {
  problem.value = null
  const text = await read(title, { noticeId: id })
  if (text) problem.value = { id, text }
}
</script>

<template>
  <section id="news" class="scroll-mt-6">
    <h2 class="font-medium text-highlighted">News</h2>
    <p class="mt-1 text-sm text-muted">
      Every week, Relio looks for new income tax pages from the Ministry of Finance.
      <template v-if="rules?.watch?.state === 'ok'">Last checked {{ day(rules.watch.checkedAt) }}.</template>
      <template v-else-if="rules?.watch">The last check did not work, so <a :href="MOF" target="_blank" rel="noopener noreferrer" class="underline">look yourself</a>.</template>
    </p>

    <template v-if="rules">
      <ul v-if="rules.notices.length" class="mt-2 divide-y divide-default">
        <li v-for="n in rules.notices.slice(0, SHOWN)" :key="n.id" class="space-y-1 py-3">
          <a :href="n.url" target="_blank" rel="noopener noreferrer" class="wrap-anywhere underline">{{ n.title }}</a>
          <div class="-ml-2.5 flex flex-wrap items-center gap-1">
            <UButton v-if="n.canDraft && settings?.reader" label="Draft the change" color="neutral" variant="ghost" :disabled="reading !== null" @click="draft(n.id, n.title)" />
            <UButton label="Dismiss" color="neutral" variant="ghost" :aria-label="`Dismiss ${n.title}`" @click="act(() => send(`/api/rules/notices/${n.id}/dismiss`, 'POST'))" />
          </div>
          <p v-if="problem?.id === n.id" class="text-sm text-error" role="alert">{{ problem.text }}</p>
        </li>
      </ul>

      <div class="mt-4 space-y-3" :class="{ 'rounded-xl bg-elevated p-4': rules.lhdn.due }">
        <p class="text-sm" :class="{ 'text-muted': !rules.lhdn.due }">
          It also compares <a :href="LHDN" target="_blank" rel="noopener noreferrer" class="underline">LHDN’s table of reliefs</a> with the week before. {{ lhdnStatus }}
        </p>
        <UButton v-if="rules.lhdn.due" label="I’ve checked" color="neutral" variant="outline" @click="act(() => send('/api/rules/lhdn-checked', 'POST'), 'Noted')" />
      </div>

      <template v-for="y in rules.law.years" :key="y.year">
        <p v-if="y.law" class="mt-4 text-sm text-muted">
          {{ y.year }} rules became law on {{ day(y.law.gazettedOn) }} (<a :href="y.law.url" target="_blank" rel="noopener noreferrer" class="underline">{{ y.act }}, Act {{ y.law.number }}</a>).
        </p>
        <p v-else class="mt-4 text-sm" :class="rules.law.watch?.blind ? 'rounded-xl bg-elevated p-4' : 'text-muted'">
          The {{ y.year }} rules are not law yet. Every week, Relio looks for {{ y.act }} on <a :href="BUDGET" target="_blank" rel="noopener noreferrer" class="underline">LHDN’s Budget page</a> and treats them as law once the Act is published there. You do not need to do anything. {{ lawStatus }}
        </p>
      </template>
    </template>
  </section>
</template>
