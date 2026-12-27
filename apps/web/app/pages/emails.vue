<script setup lang="ts">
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
const panel = ref(false)
function open(find: EmailItem, isAside: boolean): void {
  opened.value = { find, aside: isAside }
  panel.value = true
}
</script>

<template>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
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
      <div class="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 flex items-center gap-4 rounded-xl border border-accented bg-elevated p-3 shadow-lg sm:bottom-4">
        <p class="hidden min-w-0 grow text-sm text-muted sm:block">{{ decision.aside.length ? 'Unticked emails are set aside. You can bring them back for 30 days.' : 'Everything is ticked.' }}</p>
        <UButton :label="progress ?? decision.label" size="lg" :color="decision.keep.length ? 'primary' : 'neutral'" class="w-full shrink-0 justify-center sm:w-auto" :loading="busy" @click="decide(decision.keep, decision.aside, thisYear)" />
      </div>
    </template>
    <div v-else class="space-y-4 rounded-xl border border-default p-5">
      <p class="text-muted">{{ connected ? 'Nothing is waiting. New emails that may matter for tax show up here.' : 'Connect a mailbox and Relio looks for payslips, receipts and insurance statements for you.' }}</p>
      <UButton v-if="!connected" to="/settings#email" label="Connect a mailbox" />
    </div>
    <FoldSection v-if="aside.length" :title="`Set aside (${aside.length})`" hint="Open one to bring it back. They leave this list after 30 days.">
      <ul><li v-for="find in aside" :key="find.id" class="flex"><EmailRow :find="find" :this-year="thisYear" @open="open(find, true)" /></li></ul>
    </FoldSection>
    <USlideover v-model:open="panel" :title="opened?.find.subject || 'No subject'" :ui="{ title: 'wrap-anywhere' }">
      <template #body><EmailDetail v-if="opened && scope.person.value" :key="opened.find.id" :find="opened.find" :aside="opened.aside" :person-id="scope.person.value.id" @close="panel = false" /></template>
    </USlideover>
  </div>
</template>
