<script setup lang="ts">
import type { ChecksResult } from '~~/shared/checks'
import type { Savings } from '~~/shared/savings'

useHead({ title: 'Relio' })
const scope = await useScope()
const { view, error } = await useYear(scope)
const starting = ref(false)
/** The job may be a spouse's, and is in the year that was filed. */
async function addPcb(year: number, job: { id: string, personId: string }): Promise<void> {
  scope.choosePerson(job.personId)
  scope.year.value = year
  await navigateTo({ path: '/income', query: { change: 'edit', source: job.id } })
}
const { data: retention } = await useFetch('/api/retention', { key: 'retention' })
const { data: mailboxes } = await useFetch('/api/mailboxes', { key: 'mailboxes' })
const { data: emails } = await useEmails(scope.person)
const { data: ruleNews } = await useFetch('/api/rules/changes', { key: 'rule-changes', query: { year: computed(() => view.value?.year ?? scope.year.value) } })

const today = computed(() => scope.today.value)
/** Nothing is recorded and nothing is connected: the page says how to begin. */
const fresh = computed(() => !!view.value && !view.value.filed && !view.value.sources.length && !view.value.claims.length && !view.value.jobOffers.length && !view.value.documentCount && !mailboxes.value?.length && !emails.value?.waiting.length)
const steps = computed(() => view.value ? cycleSteps(view.value, today.value) : [])
const eaStep = computed(() => steps.value.find(s => s.key === 'ea'))
/** The question Home asks in a card of its own, answered where it is asked. An EA form the timeline already leads to is not asked for twice. */
const asked = computed(() => {
  const next = view.value?.next
  if (!next || !['question', 'checkDetails', 'payMissing', 'sideIncomeMissing', 'regularMissing', 'eaMissing'].includes(next.kind)) return null
  return next.kind === 'eaMissing' && eaStep.value?.sourceId === next.sourceId ? null : next.kind
})
/** A later year with something in it, to move on to once this one is filed. */
const later = computed(() => view.value?.filed ? scope.person.value?.years.filter(y => y > (view.value?.year ?? 0)).at(-1) : undefined)
const ruleReminder = computed(() => {
  if (view.value?.filed) return null
  if (ruleNews.value?.reminder === 'pages') return { title: 'Income tax news', description: 'The Ministry of Finance or LHDN has published something that may change the rules.' }
  if (ruleNews.value?.reminder === 'lhdn') return { title: 'Time to look at LHDN’s site', description: 'Relio has not been able to check the tax reliefs there for a month.' }
  if (ruleNews.value?.reminder === 'ministry') return { title: 'Check the Ministry of Finance pages', description: 'Relio has no recent reading for one or more pages.' }
  if (ruleNews.value?.reminder === 'law') return { title: 'A weekly check has stopped working', description: 'For a month, Relio has not been able to check whether the provisional tax rules have become law.' }
  return null
})
const request = useRequestFetch()
const scopeKey = computed(() => view.value ? `person=${view.value.person.id}&year=${view.value.year}` : undefined)
/** The year's check and the ways to pay less, worked out from the records alone. Both follow the year in view. */
const { data: checks } = await useAsyncData('home-checks', async () => scopeKey.value ? request<ChecksResult>(`/api/year/checks?${scopeKey.value}`) : null, { watch: [scopeKey] })
const { data: savings } = await useAsyncData('home-savings', async () => scopeKey.value ? request<Savings>(`/api/year/savings?${scopeKey.value}`) : null, { watch: [scopeKey] })
const { data: settings } = await useFetch('/api/settings', { key: 'settings' })
/** The check says when backups failed or stopped. Only it not saying so leaves the off-site copy to be named here. */
const backup = computed(() => settings.value && !checks.value?.findings.some(f => f.kind === 'backupLate') ? backupNotice(settings.value.backup) : null)
const todos = computed(() => todoRows(checks.value?.year === view.value?.year ? checks.value?.findings ?? [] : [], {
  asked: asked.value, eaInTimeline: steps.value.some(s => s.key === 'ea' && s.sourceId), dueInTimeline: steps.value.some(s => s.key === 'due' || s.key === 'late'),
  emails: emails.value?.waiting.length ?? 0,
  notices: [
    ...(backup.value ? [backup.value] : []),
    ...(retention.value?.review ? [{ title: 'Some documents have been kept long enough', description: 'Decide whether to keep them longer.', to: '/settings#keeping' }] : []),
    ...(ruleReminder.value ? [{ ...ruleReminder.value, to: '/rules#news' }] : []),
  ],
}))
/** One way to pay less, while the year can still be spent in. */
const idea = computed(() => view.value && !view.value.filed && today.value <= lastSpendingDay(view.value.year) && savings.value?.year === view.value.year ? topIdea(savings.value.ideas) : null)
/** Said when the list is empty. The suggestions and a missing income are asked for in their own places, so it does not claim there is nothing at all. */
const calm = computed(() => {
  if (!view.value) return ''
  if (asked.value || view.value.suggestions.length || !view.value.sources.length) return 'Nothing else is waiting.'
  if (view.value.filed) return 'Nothing is waiting.'
  return today.value > lastSpendingDay(view.value.year) ? `Nothing is waiting. Receipts and payslips dated ${view.value.year} can still be added.` : 'Nothing is waiting. Add receipts as you get them.'
})
</script>

<template>
  <div v-if="!scope.person.value" class="panel mx-auto mt-12 max-w-md">
    <img src="/favicon.svg" width="40" height="40" alt="Relio" class="mb-4">
    <div v-if="!starting" class="space-y-5">
      <div><h1 class="text-2xl font-semibold text-highlighted">Keep your tax reliefs in one place</h1><p class="mt-2 text-muted">Track income and receipts to estimate your tax.</p></div>
      <UButton label="Get started" size="xl" block @click="starting = true" />
    </div>
    <div v-else class="space-y-5">
      <h1 class="text-xl font-semibold text-highlighted">About you</h1>
      <PersonForm role="taxpayer" submit="Continue" />
    </div>
  </div>

  <div v-else-if="view" class="page-stack">
    <div class="page-head">
      <h1 class="text-xl font-semibold text-highlighted">Tax year {{ view.year }}</h1>
      <ScopeBar :scope="scope" />
    </div>
    <div :key="scopeKey" class="grid items-start gap-4 md:grid-cols-2">
      <HomeStart v-if="fresh" :year="view.year" />
      <HomeStand v-else :view="view" :today="today" @add-pcb="job => addPcb(view!.year, job)" />
      <HomeNext :view="view" :today="today" :later="later" @open="year => scope.year.value = year" />
    </div>
    <OwedCard v-for="owed in view.owed.filter(o => o.year !== view!.year || !view!.filed)" :key="`${view.person.id}:${owed.year}:${owed.version}`" :owed="owed" :person-id="view.person.id" :today="today" @add-pcb="job => addPcb(owed.year, job)" />
    <NextCard v-if="asked" :view="view" />
    <template v-if="!fresh" :key="scopeKey + '-details'">
      <HomeTodo :lead="todos.lead" :rest="todos.rest" :calm="calm" @open="year => { if (year) scope.year.value = year }" />
      <div class="panel divide-y divide-default py-1 empty:hidden">
        <HomeIncome v-if="view.sources.length" :view="view" :today="today" />
        <HomeReliefs :view="view" :today="today" :idea="idea" />
      </div>
      <SuggestedClaims :view="view" :quiet="!!asked || !view.sources.length" />
    </template>
    <RuleChangeNotice v-if="ruleNews?.changes.length && !view.filed" :year="view.year" :changes="ruleNews.changes" :revision="ruleNews.revision" />
  </div>
  <p v-else-if="error" class="text-muted">{{ problemOf(error) }}</p>
</template>
