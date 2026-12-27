<script setup lang="ts">
import type { Looked } from '~~/server/services/mail-search'
import type { JobDetail } from '~~/shared/jobs'
import { onlyMailLinks } from '~~/shared/mail-link'
useHead({ title: 'From your email · Relio' })
const scope = await useScope()
if (!scope.person.value) await navigateTo('/')
const { data: emails } = await useEmails(scope.person)
const { data: mailboxes } = await useFetch('/api/mailboxes', { key: 'mailboxes' })

const connected = computed(() => mailboxes.value?.some(m => m.personId === scope.person.value?.id))
const waiting = computed(() => emails.value?.waiting ?? [])
const aside = computed(() => emails.value?.aside ?? [])
const thisYear = computed(() => Number(scope.today.value.slice(0, 4)))
const years = computed(() => emailYears(groupEmails(waiting.value), thisYear.value))
const { decide, busy, progress } = useEmailDecisions()
const unticked = ref(new Set<string>())
const decision = computed(() => emailDecision(years.value, unticked.value))
/** The years someone opened or folded by hand. */
const chosen = ref(new Map<number, boolean>())
const isOpen = (year: number): boolean => openYear(years.value, year, chosen.value)
const setOpen = (year: number, open: boolean): void => { chosen.value = new Map(chosen.value).set(year, open) }
const opened = ref<{ find: EmailItem, aside: boolean }>()

/** For anything the hourly check did not pick up. A job's missing months arrive in the address, from Home or the year's checks, and are looked for at once. */
const lookInMail = useMailLookup()
const wanted = reactive({ text: '', month: '' })
function lookFor(): void {
  if (scope.person.value && wanted.text.trim()) lookInMail({ personId: scope.person.value.id, text: wanted.text.trim(), month: wanted.month || null })
}
const route = useRoute()
/** A search that finished while the person was elsewhere is opened from its notice, with what it found. */
async function showSearch(id: string): Promise<void> {
  const personId = scope.person.value?.id
  if (!personId) return
  try {
    const { out, about } = await $fetch<JobDetail<Looked>>(`/api/jobs/${id}`)
    if (out && about.kind === 'search-mail') lookInMail({ personId, found: { looked: out, months: about.months } })
  }
  catch { /* Too old to show. The search box is right here. */ }
  void navigateTo({ path: '/emails' }, { replace: true })
}
watch(() => route.query.search, (id) => { if (typeof id === 'string' && import.meta.client) void showSearch(id) })
onMounted(() => {
  if (typeof route.query.search === 'string') return void showSearch(route.query.search)
  const months = String(route.query.months ?? '').split(',').filter(m => /^\d{4}-(0[1-9]|1[0-2])$/.test(m))
  if (!scope.person.value || typeof route.query.job !== 'string' || !months.length) return
  lookInMail({ personId: scope.person.value.id, job: { id: route.query.job, months } })
  void navigateTo({ path: '/emails' }, { replace: true })
})
const panel = ref(false)
function open(find: EmailItem, isAside: boolean): void {
  opened.value = { find, aside: isAside }
  panel.value = true
}
</script>

<template>
  <div class="page-stack">
    <div class="page-head">
      <h1 class="text-xl font-semibold text-highlighted">From your email</h1>
      <USelect
        v-if="scope.people.value.length > 1" :model-value="scope.person.value?.id" aria-label="Person"
        :items="scope.people.value.map(p => ({ label: p.name, value: p.id }))" @update:model-value="scope.choosePerson"
      />
    </div>
    <template v-if="years.length">
      <p class="text-sm text-muted">Untick what is not for tax and keep the rest. Copies go to Records, and nothing counts until you confirm it.</p>
      <template v-for="y in years" :key="y.year">
        <EmailYearHead v-if="years.length > 1" v-model:unticked="unticked" :year="y" :busy="busy" :open="isOpen(y.year)" @update:open="open => setOpen(y.year, open)" />
        <h2 v-else-if="y.heading" class="pt-2 text-lg font-semibold text-highlighted">{{ y.heading }}</h2>
        <EmailGroupCard v-for="group in isOpen(y.year) ? y.groups : []" :key="`${scope.person.value?.id}-${group.key}`" v-model:unticked="unticked" :group="group" :this-year="thisYear" :named-year="y.heading !== null" :busy="busy" @open="find => open(find, false)" />
      </template>
      <div class="decision">
        <p class="hidden min-w-0 grow text-sm text-muted sm:block">{{ progress ? 'You can leave this page. Relio keeps going.' : decision.aside.length ? 'Unticked emails are set aside. You can bring them back for 30 days.' : 'Everything is ticked.' }}</p>
        <UButton :label="progress ?? decision.label" size="lg" :color="decision.keep.length ? 'primary' : 'neutral'" class="w-full shrink-0 justify-center sm:w-auto" :loading="busy" @click="decide(decision.keep, decision.aside, thisYear)" />
      </div>
    </template>
    <div v-else class="empty-state">
      <p class="text-muted">{{ connected ? 'Nothing is waiting. New emails that may matter for tax show up here.' : 'Connect a mailbox and Relio looks for payslips, receipts and insurance statements for you.' }}</p>
      <UButton v-if="!connected" to="/settings#email" label="Connect a mailbox" />
    </div>
    <FoldSection v-if="connected" id="look" class="panel py-1" title="Look for an email" hint="For anything Relio did not pick up">
      <form class="flex flex-wrap items-end gap-2" @submit.prevent="lookFor">
        <UFormField label="Sender, subject, or a link to the email" help="Paste links copied from your webmail, one to a line, to go straight to those emails." class="min-w-0 grow basis-full">
          <UTextarea v-model="wanted.text" autocomplete="off" autoresize :rows="1" :maxrows="6" class="w-full" maxlength="4000" aria-label="Sender, subject, or a link to the email" @keydown.enter.exact.prevent="lookFor" />
        </UFormField>
        <UFormField v-if="!onlyMailLinks(wanted.text)" label="Month (optional)"><UInput v-model="wanted.month" type="month" class="w-44" /></UFormField>
        <UButton type="submit" label="Look" color="neutral" variant="outline" :disabled="!wanted.text.trim()" />
      </form>
    </FoldSection>
    <FoldSection v-if="aside.length" :title="`Set aside (${aside.length})`" hint="Open one to bring it back. They leave this list after 30 days.">
      <ul><li v-for="find in aside" :key="find.id" class="flex"><EmailRow :find="find" :this-year="thisYear" @open="open(find, true)" /></li></ul>
    </FoldSection>
    <USlideover v-model:open="panel" :title="opened?.find.subject || 'No subject'" :ui="{ title: 'wrap-anywhere' }">
      <template #body><EmailDetail v-if="opened && scope.person.value" :key="opened.find.id" :find="opened.find" :aside="opened.aside" :person-id="scope.person.value.id" @close="panel = false" /></template>
    </USlideover>
  </div>
</template>
