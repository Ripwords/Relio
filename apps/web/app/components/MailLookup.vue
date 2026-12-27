<script setup lang="ts">
import type { FoundRef, Hit, Looked, PickOffer } from '~~/server/services/mail-search'
import { onlyMailLinks } from '~~/shared/mail-link'
import { monthName } from '~~/shared/months'
import type { MailLookupAsk } from '~/composables/useMailLookup'

/** Looks in the person's own mailboxes for something Relio did not pick up, and keeps what they tick. Nothing here goes to an AI service. */
const ask = defineProps<MailLookupAsk>()
const emit = defineEmits<{ close: [] }>()
const { keepFound, busy } = useEmailDecisions()
const { act, busy: adding } = useAct()

/** A job's months, until the person chooses to search in their own words. */
const job = ref(ask.job)
const text = ref(ask.text ?? '')
const month = ref(ask.month ?? '')
const looked = ref<Looked>()
const problem = ref<string>()
const looking = ref(false)
const ticked = ref(new Set<string>())
const offers = ref<PickOffer[]>()
let latest = 0

const title = computed(() => job.value ? `Payslips for ${monthsLine(job.value.months)}` : 'Look for an email')
const about = computed(() => job.value ? `${job.value.name ? `${job.value.name}. ` : ''}Searching your mailboxes by the payslips already kept.` : 'Searches every folder of your mailboxes. Nothing goes to an AI service.')
const hits = computed(() => looked.value?.hits ?? [])
const chosen = computed(() => keepable(hits.value).filter(h => ticked.value.has(hitKey(h))))
const where = computed(() => looked.value ? lookedLine(looked.value) : '')
/** Links say which emails, so a month has nothing to add. */
const links = computed(() => onlyMailLinks(text.value))
/** Whether the list on screen came from links: each row then says which mailbox it is in. */
const byLink = ref(false)
const missed = computed(() => looked.value ? missLines(looked.value.misses) : [])
const manyMonths = computed(() => (job.value?.months.length ?? 0) > 1)

async function look(): Promise<void> {
  if (!job.value && !text.value.trim()) return
  const mine = ++latest
  looking.value = true
  problem.value = undefined
  offers.value = undefined
  try {
    const body = job.value ? { person: ask.personId, job: job.value.id, months: job.value.months } : { person: ask.personId, text: text.value.trim(), month: links.value ? null : month.value || null }
    const pasted = !job.value && links.value
    const result = await send<Looked>('/api/emails/search', 'POST', body)
    if (mine !== latest) return
    byLink.value = pasted
    looked.value = result
    ticked.value = preTicked(result.hits)
  }
  catch (error) { if (mine === latest) problem.value = problemOf(error) }
  finally { if (mine === latest) looking.value = false }
}
function tick(hit: Hit, on: boolean): void {
  const next = new Set(ticked.value)
  if (on) next.add(hitKey(hit))
  else next.delete(hitKey(hit))
  ticked.value = next
}
/** From a job's months to the person's own words, with the month kept when there is only one. */
function ownWords(): void {
  month.value = job.value?.months.length === 1 ? job.value.months[0] ?? '' : ''
  job.value = undefined
  looked.value = undefined
}
async function keep(): Promise<void> {
  const refs: FoundRef[] = chosen.value.map(h => h.ref)
  const offered = await keepFound(ask.personId, refs, job.value !== undefined)
  if (offered === null) return
  if (offered.length) offers.value = offered
  else emit('close')
}
/** One sender is offered once, however many of the person's mailboxes its mail was kept from. The rule is made in each of those. */
const senders = computed(() => [...Map.groupBy(offers.value ?? [], o => o.sender).values()])
async function always(own: PickOffer[]): Promise<void> {
  if (!await act(async () => {
    for (const { senderName: _, ...rule } of own) await send('/api/mail-picks', 'POST', rule)
  }, 'Picked up from now on')) return
  offers.value = offers.value?.filter(o => !own.includes(o))
  if (!offers.value?.length) emit('close')
}

/** What an email says, fetched only when someone asks to see it. */
const shown = ref<{ key: string, text?: string, files?: { name: string, locked: boolean }[], problem?: string }>()
async function peek(hit: Hit): Promise<void> {
  const key = hitKey(hit)
  if (shown.value?.key === key) return void (shown.value = undefined)
  shown.value = { key }
  try {
    const mail = await send<{ text: string, files: { name: string, locked: boolean }[] }>('/api/emails/peek', 'POST', { person: ask.personId, ref: hit.ref })
    if (shown.value?.key === key) shown.value = { key, ...mail }
  }
  catch (error) { if (shown.value?.key === key) shown.value = { key, problem: problemOf(error) } }
}
const note = (hit: Hit): string | null => hit.state === 'aside' ? 'Set aside earlier' : hit.state === 'kept' ? 'Already in Records' : hit.state === 'waiting' ? 'Waiting on your list' : null

onMounted(() => { if (job.value || text.value.trim()) void look() })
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
          <p class="text-default">Kept in Records. Relio did not recognise this mail by itself, so next month's would be missed too.</p>
          <div v-for="[offer, ...rest] in senders" :key="offer!.sender" class="space-y-2 rounded-xl border border-default p-3">
            <p class="min-w-0 text-highlighted wrap-anywhere">Always pick up mail like this from {{ offer!.senderName ?? offer!.sender }}</p>
            <p class="text-sm text-muted wrap-anywhere">{{ offer!.sender }}<template v-if="offer!.words">, with “{{ offer!.words }}” in the subject</template>. You can remove this in Settings, under Email.</p>
            <UButton label="Always pick up" :loading="adding" @click="always([offer!, ...rest])" />
          </div>
        </div>

        <div v-else-if="looking" class="space-y-3" role="status" aria-label="Looking in your mailboxes"><p class="text-sm text-muted">Looking in your mailboxes</p><USkeleton class="h-12 w-full" /><USkeleton class="h-12 w-full" /></div>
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
          <ul v-if="hits.length" class="divide-y divide-default" aria-label="Emails found">
            <li v-for="hit in hits" :key="hitKey(hit)" class="py-1">
              <div class="flex items-start gap-1">
                <label v-if="hit.state !== 'kept'" class="flex size-11 shrink-0 cursor-pointer items-center justify-center"><UCheckbox size="xl" :model-value="ticked.has(hitKey(hit))" :disabled="busy" :aria-label="`Keep ${hit.senderName ?? hit.sender}, ${hit.subject || 'no subject'}`" @update:model-value="on => tick(hit, on === true)" /></label>
                <span v-else class="flex size-11 shrink-0 items-center justify-center text-success"><UIcon name="i-lucide-check" class="size-5" /></span>
                <button type="button" class="min-w-0 grow rounded-lg px-2 py-2 text-left hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary" :aria-expanded="shown?.key === hitKey(hit)" @click="peek(hit)">
                  <span class="flex items-baseline justify-between gap-3">
                    <span class="min-w-0 truncate text-highlighted">{{ hit.senderName ?? hit.sender }}</span>
                    <span class="shrink-0 text-sm whitespace-nowrap text-muted">{{ day(hit.sentOn) }}</span>
                  </span>
                  <span class="block text-sm text-default wrap-anywhere">{{ hit.subject || 'No subject' }}</span>
                  <span v-if="hit.attachments.length" class="flex items-start gap-1 text-sm text-muted"><UIcon name="i-lucide-paperclip" class="mt-0.5 size-4 shrink-0" /><span class="min-w-0 wrap-anywhere">{{ hit.attachments.join(', ') }}</span></span>
                  <span v-if="byLink || note(hit) || (manyMonths && hit.period)" class="block text-sm text-muted wrap-anywhere">{{ [byLink ? `Found in ${hit.mailbox}` : null, manyMonths && hit.period ? `For ${monthName(Number(hit.period.slice(5)))}` : null, note(hit)].filter(Boolean).join(' · ') }}</span>
                </button>
                <UButton v-if="hit.state === 'kept' && hit.documentId" :to="{ path: '/records', query: { document: hit.documentId } }" label="Open" color="neutral" variant="outline" class="mt-2 shrink-0" @click="emit('close')" />
              </div>
              <div v-if="shown?.key === hitKey(hit)" class="mb-2 ml-12 space-y-2 rounded-lg bg-elevated/60 p-3 text-sm">
                <p v-if="shown.problem" class="text-muted">{{ shown.problem }}</p>
                <USkeleton v-else-if="shown.text === undefined" class="h-4 w-3/4" />
                <template v-else>
                  <p v-if="shown.files?.some(f => f.locked)" class="flex items-center gap-1 text-muted"><UIcon name="i-lucide-lock" class="size-4" />A file is locked. Keep it, then enter its password in Records.</p>
                  <p class="max-h-48 overflow-y-auto whitespace-pre-line wrap-anywhere">{{ shown.text.trim() || 'This email has no text.' }}</p>
                </template>
              </div>
            </li>
          </ul>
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
      <p class="min-w-0 text-sm text-muted">Looked in {{ where }}.</p>
      <div class="flex gap-2">
        <UButton v-if="job" label="Search in my own words" color="neutral" variant="ghost" :disabled="busy" @click="ownWords" />
        <UButton :label="`Keep ${chosen.length}`" :disabled="!chosen.length" :loading="busy" @click="keep" />
      </div>
    </template>
    <template v-else-if="offers" #footer>
      <span /><UButton label="Not now" color="neutral" variant="ghost" @click="emit('close')" />
    </template>
  </UModal>
</template>
