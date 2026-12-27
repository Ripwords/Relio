<script setup lang="ts">
import type { TodoExtras } from '~/utils/home'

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
const { data: settings } = await useFetch('/api/settings', { key: 'settings' })
const { data: retention } = await useFetch('/api/retention', { key: 'retention' })
const { data: mailboxes } = await useFetch('/api/mailboxes', { key: 'mailboxes' })
const { data: emails } = await useEmails(scope.person)
const { data: ruleNews } = await useFetch('/api/rules/changes', { key: 'rule-changes', query: { year: computed(() => view.value?.year ?? scope.year.value) } })

const today = computed(() => scope.today.value)
/** Nothing is recorded and nothing is connected: the page says how to begin. */
const fresh = computed(() => !!view.value && !view.value.filed && !view.value.sources.length && !view.value.claims.length && !view.value.jobOffers.length && !view.value.documentCount && !mailboxes.value?.length && !emails.value?.waiting.length)
const eaStep = computed(() => view.value ? cycleSteps(view.value, today.value).find(s => s.key === 'ea') : undefined)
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
  if (ruleNews.value?.reminder === 'law') return { title: 'A weekly check has stopped working', description: 'For a month, Relio has not been able to check whether the provisional tax rules have become law.' }
  return null
})
const todos = computed(() => {
  if (!view.value) return []
  const backup = settings.value ? backupNotice(settings.value.backup) : null
  const notices: TodoExtras['notices'] = [
    ...(backup ? [backup] : []),
    ...(retention.value?.review ? [{ title: 'Some documents have been kept long enough', description: 'Decide whether to keep them longer.', to: '/settings#keeping' }] : []),
    ...(ruleReminder.value ? [{ ...ruleReminder.value, to: '/rules#news' }] : []),
  ]
  return todoItems(view.value, {
    today: today.value, asked: asked.value, eaInTimeline: eaStep.value?.sourceId ?? null, emails: emails.value?.waiting.length ?? 0,
    lockedMailbox: mailboxes.value?.find(m => m.problem === 'signIn')?.address ?? null, notices,
  })
})
const calm = computed(() => view.value && today.value > lastSpendingDay(view.value.year) ? `Nothing is waiting. Receipts and payslips dated ${view.value.year} can still be added.` : 'Nothing is waiting. Add receipts as you get them.')
</script>

<template>
  <div v-if="!scope.person.value" class="mx-auto flex min-h-[70dvh] max-w-sm flex-col justify-center">
    <div v-if="!starting" class="space-y-5">
      <div><h1 class="text-2xl font-semibold text-highlighted">Keep your tax reliefs in one place</h1><p class="mt-2 text-muted">Add income and receipts through the year. Relio works out what you can claim and what you will owe.</p></div>
      <UButton label="Get started" size="xl" block @click="starting = true" />
    </div>
    <div v-else class="space-y-5">
      <h1 class="text-xl font-semibold text-highlighted">About you</h1>
      <PersonForm role="taxpayer" submit="Continue" />
    </div>
  </div>

  <div v-else-if="view" class="space-y-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-semibold text-highlighted">Tax year {{ view.year }}</h1>
      <ScopeBar :scope="scope" />
    </div>
    <div class="grid gap-4 sm:grid-cols-2">
      <HomeStart v-if="fresh" :year="view.year" />
      <HomeStand v-else :view="view" :today="today" @add-pcb="job => addPcb(view!.year, job)" />
      <HomeNext :view="view" :today="today" :later="later" @open="year => scope.year.value = year" />
    </div>
    <OwedCard v-for="owed in view.owed.filter(o => o.year !== view!.year || !view!.filed)" :key="`${view.person.id}:${owed.year}:${owed.version}`" :owed="owed" :person-id="view.person.id" :today="today" @add-pcb="job => addPcb(owed.year, job)" />
    <NextCard v-if="asked" :view="view" />
    <template v-if="!fresh">
      <HomeReliefs :view="view" :today="today" />
      <HomeIncome v-if="view.sources.length" :view="view" :today="today" />
      <HomeTodo :items="todos" :calm="calm" @open="year => scope.year.value = year" />
      <SuggestedClaims :view="view" :quiet="!!asked || !view.sources.length" />
    </template>
    <RuleChangeNotice v-if="ruleNews?.changes.length && !view.filed" :year="view.year" :changes="ruleNews.changes" :revision="ruleNews.revision" />
  </div>
  <p v-else-if="error" class="text-muted">{{ problemOf(error) }}</p>
</template>
