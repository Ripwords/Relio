<script setup lang="ts">
import type { FoundRef, Looked, PickOffer } from '~~/server/services/mail-search'
import { missLines, onlyMailLinks } from '~~/shared/mail-link'
import type { MailLookupAsk } from '~/composables/useMailLookup'

/** Looks in the person's own mailboxes for something Relio did not pick up, and keeps what they tick. Nothing here goes to an AI service. */
const ask = defineProps<MailLookupAsk>()
const emit = defineEmits<{ close: [] }>()
const { keepFound, busy, progress } = useEmailDecisions()
const { run } = useJobs()

/** A job's months, until the person chooses to search in their own words. */
const job = ref(ask.job)
const text = ref(ask.text ?? '')
const month = ref(ask.month ?? '')
const looked = ref<Looked | undefined>(ask.found?.looked)
/** The months a search that ran earlier was for. They are payslips, and are kept as such. */
const months = ask.found?.months ?? null
const problem = ref<string>()
const looking = ref(false)
const ticked = ref(ask.found ? preTicked(ask.found.looked.hits) : new Set<string>())
const offers = ref<PickOffer[]>()
let latest = 0

const title = computed(() => job.value ? `Payslips for ${monthsLine(job.value.months)}` : months ? `Payslips for ${monthsLine(months)}` : 'Look for an email')
const about = computed(() => job.value ? `${job.value.name ? `${job.value.name}. ` : ''}Searching your mailboxes by the payslips already kept.` : 'Searches every folder of your mailboxes. Nothing goes to an AI service.')
const hits = computed(() => looked.value?.hits ?? [])
const chosen = computed(() => keepable(hits.value).filter(h => ticked.value.has(hitKey(h))))
const where = computed(() => looked.value ? lookedLine(looked.value) : '')
/** Links say which emails, so a month has nothing to add. */
const links = computed(() => onlyMailLinks(text.value))
/** Whether the list on screen came from links: each row then says which mailbox it is in. */
const byLink = ref(false)
const missed = computed(() => looked.value ? missLines(looked.value.misses) : [])
const manyMonths = computed(() => (job.value?.months.length ?? months?.length ?? 0) > 1)

async function look(): Promise<void> {
  if (!job.value && !text.value.trim()) return
  const mine = ++latest
  looking.value = true
  problem.value = undefined
  offers.value = undefined
  try {
    const body = job.value ? { person: ask.personId, job: job.value.id, months: job.value.months } : { person: ask.personId, text: text.value.trim(), month: links.value ? null : month.value || null }
    const pasted = !job.value && links.value
    const result = await run<Looked>('/api/emails/search', body)
    if (mine !== latest) return
    byLink.value = pasted
    looked.value = result
    ticked.value = preTicked(result.hits)
  }
  catch (error) { if (mine === latest) problem.value = problemOf(error) }
  finally { if (mine === latest) looking.value = false }
}
/** From a job's months to the person's own words, with the month kept when there is only one. */
function ownWords(): void {
  month.value = job.value?.months.length === 1 ? job.value.months[0] ?? '' : ''
  job.value = undefined
  looked.value = undefined
}
async function keep(): Promise<void> {
  const refs: FoundRef[] = chosen.value.map(h => h.ref)
  const offered = await keepFound(ask.personId, refs, job.value !== undefined || months !== null)
  if (offered === null) return
  if (offered.length) offers.value = offered
  else emit('close')
}
onMounted(() => { if (!ask.found && (job.value || text.value.trim())) void look() })
</script>

<template>
  <UModal :title="title" :description="about" :ui="{ footer: 'flex-wrap justify-between gap-3' }" @update:open="(open: boolean) => { if (!open) emit('close') }">
    <template #body>
      <div class="space-y-4">
        <form v-if="!job && !offers" class="flex flex-wrap items-end gap-2" @submit.prevent="look">
          <UFormField label="Sender, subject, or a link to the email" :help="links ? undefined : 'Paste links copied from your webmail, one to a line, to go straight to those emails.'" class="min-w-0 grow basis-full">
            <UTextarea v-model="text" autofocus autocomplete="off" autoresize :rows="1" :maxrows="6" class="w-full" maxlength="4000" aria-label="Sender, subject, or a link to the email" @keydown.enter.exact.prevent="look" />
          </UFormField>
          <UFormField v-if="!links" label="Month (optional)"><UInput v-model="month" type="month" class="w-44" /></UFormField>
          <UButton type="submit" label="Look" :loading="looking" :disabled="!text.trim()" />
        </form>

        <!-- After keeping: the one thing that stops it being missed again. -->
        <div v-if="offers" class="space-y-3">
          <MailPicks :offers="offers" @done="emit('close')" />
        </div>

        <div v-else-if="looking" class="space-y-3" role="status" aria-label="Looking in your mailboxes"><p class="text-sm text-muted">Looking in your mailboxes. You can leave this page. Relio keeps going.</p><USkeleton class="h-12 w-full" /><USkeleton class="h-12 w-full" /></div>
        <div v-else-if="problem" class="space-y-3">
          <p class="text-muted">{{ problem }}</p>
          <UButton label="Try again" color="neutral" variant="outline" @click="look" />
        </div>
        <template v-else-if="looked">
          <div v-if="missed.length" class="space-y-1">
            <p v-for="line in missed" :key="line" class="text-default">{{ line }}</p>
            <p class="text-sm text-muted">Search by the sender or a word from the subject instead.</p>
          </div>
          <div v-for="box in looked.stuck" :key="box.id" class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-warning/25 bg-warning/10 p-3">
            <p class="min-w-0 text-sm text-default wrap-anywhere">{{ box.problem === 'signIn' ? `Relio can no longer sign in to ${box.address}, so it was not searched.` : `${box.address} could not be reached, so it was not searched.` }}</p>
            <UButton v-if="box.problem === 'signIn'" to="/settings#email" label="Enter the password" color="neutral" variant="outline" class="shrink-0" @click="emit('close')" />
            <UButton v-else label="Try again" color="neutral" variant="outline" class="shrink-0" @click="look" />
          </div>
          <MailHits v-if="hits.length" v-model:ticked="ticked" :hits="hits" :person-id="ask.personId" :busy="busy" :by-link="byLink" :many-months="manyMonths" @open="emit('close')" />
          <!-- Nothing found is never the end: where it looked, and the two other ways. -->
          <div v-else-if="missed.length" class="flex flex-wrap gap-2">
            <UButton v-if="looked.misses.noMailbox" to="/settings#email" label="Connect a mailbox" color="neutral" variant="outline" @click="emit('close')" />
            <UButton to="/add" label="Add the file" color="neutral" variant="outline" @click="emit('close')" />
          </div>
          <div v-else class="space-y-3">
            <p class="text-default">
              <template v-if="!looked.mailboxes && !looked.stuck.length">No mailbox is connected for this person.</template>
              <template v-else-if="looked.mailboxes">Nothing found{{ job ? ` for ${monthsLine(job.months)}` : '' }}. Looked in {{ where }}.</template>
            </p>
            <p v-if="looked.mailboxes || looked.stuck.length" class="text-sm text-muted">{{ job ? 'It may have come from another sender or under another name. If you have the PDF, drop it on Add or in Chat and Relio reads it.' : 'Try the sender\u2019s address, or one word from the subject. If you have the file, drop it on Add or in Chat.' }}</p>
            <div class="flex flex-wrap gap-2">
              <UButton v-if="!looked.mailboxes && !looked.stuck.length" to="/settings#email" label="Connect a mailbox" @click="emit('close')" />
              <UButton v-else-if="job" label="Search by sender or subject" color="neutral" variant="outline" @click="ownWords" />
              <UButton to="/add" label="Add the file" color="neutral" variant="outline" @click="emit('close')" />
            </div>
          </div>
          <p v-if="hits.length && looked.more" class="text-sm text-muted">There is more than is shown. {{ job ? 'Search by sender or subject to narrow it.' : 'Add a word or a month to narrow it.' }}</p>
        </template>
      </div>
    </template>
    <template v-if="!offers && looked && hits.length && !looking" #footer>
      <p class="min-w-0 text-sm text-muted">{{ progress ? 'You can leave this page. Relio keeps going.' : `Looked in ${where}.` }}</p>
      <div class="ml-auto flex gap-2">
        <UButton v-if="job" label="Search in my own words" color="neutral" variant="ghost" :disabled="busy" @click="ownWords" />
        <UButton :label="progress ?? `Keep ${chosen.length}`" :disabled="!chosen.length" :loading="busy" @click="keep" />
      </div>
    </template>
    <template v-else-if="offers" #footer>
      <span /><UButton label="Not now" color="neutral" variant="ghost" @click="emit('close')" />
    </template>
  </UModal>
</template>
