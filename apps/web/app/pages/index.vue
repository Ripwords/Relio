<script setup lang="ts">
import { beyondHome, checkRows, checksSummary } from '~~/shared/checks'
useHead({ title: 'Relio' })
const scope = await useScope()
const { view, error } = await useYear(scope)
const { found: lastChance, hide } = useYearEnd(view, scope.today)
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
/** Worked out after the page is up: it goes through the whole year again. */
const { data: checks } = useLazyAsyncData('checks', async () => scope.person.value ? $fetch('/api/checks', { query: { person: scope.person.value.id, year: scope.year.value } }) : null, { server: false, watch: [() => scope.person.value?.id, scope.year] })
/** Only what nothing else on this page says. */
const more = computed(() => checks.value && view.value && checks.value.year === view.value.year ? beyondHome(checks.value.findings, view.value.next.kind) : [])
const showMore = ref(false)

/** Named as Records names it: who it is from, or else what it is and its amount. */
const unsortedTitle = (item: { vendor: string | null, totalSen: number | null }): string =>
  recordTitle({ issuer: item.vendor ? { name: item.vendor } : null, kind: null, pay: null, totalSen: item.totalSen })
/** Reading is what sorts a document, so one press can sort them all. Nothing is sent until it is pressed. */
const { waiting: toSort, progress: sortingAt, stopping: sortingStops, readAll: sortAll, stop: stopSorting } = useReadMany(
  'documents',
  skip => documentsToSort((view.value?.unsorted ?? []).map(u => ({ id: u.id, role: u.damaged ? 'damaged' as const : 'unsorted' as const, binnedAt: null })), skip),
  () => view.value?.year,
)
/** What else waits in Records, in one line. The documents to sort have a list of their own below. */
const inRecords = computed(() => view.value ? waitingLine(view.value.recordsWaiting) : null)
const notices = computed(() => {
  const list: { title: string, description: string, to: string, action: string }[] = []
  const backup = settings.value ? backupNotice(settings.value.backup) : null
  if (backup) list.push(backup)
  const locked = mailboxes.value?.find(m => m.problem === 'signIn')
  if (locked) list.push({ title: 'Relio can no longer read your email', description: `Enter the password for ${locked.address} again.`, to: '/settings#email', action: 'See email' })
  if (retention.value?.review) list.push({ title: 'Some documents have been kept long enough', description: 'Decide whether to keep them longer.', to: '/settings#keeping', action: 'Review' })
  return list
})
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
    <EstimateCard v-if="view.sources.length" :view="view" />
    <OwedCard v-for="owed in view.owed" :key="`${view.person.id}:${owed.year}:${owed.version}`" :owed="owed" :person-id="view.person.id" :today="scope.today.value" @add-pcb="job => addPcb(owed.year, job)" />
    <NuxtLink v-if="emails?.waiting.length" to="/emails" class="flex min-h-14 items-center gap-3 border-y border-default py-2">
      <UIcon name="i-lucide-mail" class="size-5 shrink-0 text-muted" />
      <span class="min-w-0 grow"><span class="block text-highlighted">{{ plural(emails.waiting.length, 'email') }} to look at</span><span class="block text-sm text-muted">Found in your mailbox. Choose which to keep.</span></span>
      <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
    </NuxtLink>
    <NextCard v-if="!lastChance || view.next.kind !== 'nothing'" :view="view" :today="scope.today.value" />
    <YearEndCard v-if="lastChance" :found="lastChance" :year="view.year" @hide="hide" />
    <NuxtLink v-if="view.sources.length" to="/income" class="flex min-h-14 items-center gap-3 border-y border-default py-2">
      <UIcon name="i-lucide-wallet" class="size-5 shrink-0 text-muted" />
      <span class="min-w-0 grow"><span class="block text-highlighted">Income</span><span class="block text-sm text-muted">Jobs, side work, pay changes and bonuses</span></span>
      <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
    </NuxtLink>
    <SuggestedClaims :view="view" />
    <section v-if="view.unsorted.length">
      <h2 class="font-medium text-highlighted">Say what {{ view.unsorted.length === 1 ? 'this document is' : `these ${view.unsorted.length} documents are` }} for</h2>
      <!-- The main thing to do here only when nothing else on the page is. -->
      <ReadManyBox
        v-if="settings?.reader && (sortingAt || toSort.length >= SORT_AT_LEAST)" class="mt-3" :label="`Read ${toSort.length} documents for me`" :solid="view.next.kind === 'sortDocuments'"
        :note="`This sends them, one at a time, to ${settings.reader.name} to say what each is. A relief it finds waits as a suggested claim until you confirm it. Or open each one below.`"
        :progress="sortingAt" :stopping="sortingStops" @read="sortAll" @stop="stopSorting"
      />
      <ul class="divide-y divide-default">
        <li v-for="item in view.unsorted.slice(0, 5)" :key="item.id">
          <NuxtLink :to="{ path: '/records', query: { document: item.id } }" class="flex min-h-12 items-center gap-3 py-1">
            <UIcon name="i-lucide-file-question-mark" class="size-5 shrink-0 text-muted" />
            <span class="min-w-0 grow"><span class="block truncate text-highlighted">{{ unsortedTitle(item) }}</span><span v-if="!item.vendor" class="block truncate text-sm text-muted">{{ item.fileName }}</span></span>
            <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
          </NuxtLink>
        </li>
      </ul>
      <UButton v-if="view.unsorted.length > 5" to="/records" label="See all in Records" color="neutral" variant="link" class="px-0" />
    </section>
    <NuxtLink v-if="inRecords" :to="{ path: '/records', query: { show: 'needs' } }" class="flex min-h-14 items-center gap-3 border-y border-default py-2">
      <UIcon name="i-lucide-receipt" class="size-5 shrink-0 text-muted" />
      <span class="min-w-0 grow"><span class="block text-highlighted">{{ inRecords }}</span><span class="block text-sm text-muted">Open them in Records to claim a relief or say which copy to keep.</span></span>
      <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
    </NuxtLink>
    <section v-if="more.length" aria-label="More to check">
      <button type="button" class="flex min-h-14 w-full items-center gap-3 border-y border-default py-2 text-left" :aria-expanded="showMore" @click="showMore = !showMore">
        <UIcon name="i-lucide-list-checks" class="size-5 shrink-0 text-muted" />
        <span class="min-w-0 grow"><span class="block text-highlighted">{{ more.length }} more {{ more.length === 1 ? 'thing' : 'things' }} to check</span><span class="block text-sm text-muted">{{ checksSummary(more) }}</span></span>
        <UIcon name="i-lucide-chevron-down" class="size-5 shrink-0 text-dimmed" :class="{ 'rotate-180': showMore }" />
      </button>
      <CheckList v-if="showMore" :groups="checkRows(more)" />
    </section>
    <section v-if="view.unfiledYear" class="space-y-4 rounded-xl border border-default p-5">
      <div><h2 class="font-medium text-highlighted">{{ view.unfiledYear }} is not marked as filed</h2><p class="mt-1 text-sm text-muted">If you have filed it, mark it so Relio can work out what is left to pay or refund. If not, file it soon, because LHDN can charge a penalty.</p></div>
      <UButton :label="`Open ${view.unfiledYear}`" color="neutral" variant="outline" @click="scope.year.value = view.unfiledYear" />
    </section>
    <RuleChangeNotice :view="view" />
    <UAlert v-for="notice in notices" :key="notice.title" color="warning" variant="subtle" :title="notice.title" :description="notice.description" :ui="{ description: 'wrap-anywhere' }" :actions="[{ label: notice.action, size: 'md', to: notice.to, color: 'neutral', variant: 'outline' }]" />
  </div>
  <p v-else-if="error" class="text-muted">{{ problemOf(error) }}</p>
</template>
