<script setup lang="ts">
import type { PickOffer } from '~~/server/services/mail-search'
import type { EmailState, FindResult } from '~~/shared/chat'

/** What a search of the mailboxes found, in the chat: the person ticks and keeps. The chat keeps nothing from a search by itself. */
const { result, states, personId } = defineProps<{ result: FindResult, states: EmailState[], personId: string }>()
const { keepFound, busy, progress } = useEmailDecisions()

/** Each email as it stands now, so one kept since is not offered again. */
const hits = computed(() => result.looked.hits.map((hit) => {
  const now = states.find(s => s.key === hit.key)
  return now ? { ...hit, state: now.status, documentId: now.status === 'kept' ? now.documentId : null } : hit
}))
const ticked = ref(preTicked(result.looked.hits))
const chosen = computed(() => keepable(hits.value).filter(h => ticked.value.has(hitKey(h))))
const left = computed(() => keepable(hits.value).length)
const offers = ref<PickOffer[]>([])
const { looked, job } = result
const title = computed(() => job ? `Payslips for ${monthsLine(job.months)}` : 'Found in your email')

async function keep(): Promise<void> {
  const offered = await keepFound(personId, chosen.value.map(h => h.ref), job !== null)
  if (offered) offers.value = offered
}
</script>

<template>
  <section class="panel space-y-3" :aria-label="title">
    <div>
      <h3 class="text-sm font-medium text-highlighted">{{ title }}</h3>
      <p v-if="looked.mailboxes" class="text-sm text-muted">{{ job?.name ? `${job.name}. ` : '' }}Looked in {{ lookedLine(looked) }}.</p>
    </div>
    <div v-for="box in looked.stuck" :key="box.id" class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-warning/25 bg-warning/10 p-3">
      <p class="min-w-0 text-sm text-default wrap-anywhere">{{ box.problem === 'signIn' ? `Relio can no longer sign in to ${box.address}, so it was not searched.` : `${box.address} could not be reached, so it was not searched.` }}</p>
      <UButton v-if="box.problem === 'signIn'" to="/settings#email" label="Enter the password" color="neutral" variant="outline" class="shrink-0" />
    </div>
    <template v-if="hits.length">
      <MailHits v-model:ticked="ticked" :hits="hits" :person-id="personId" :busy="busy" :many-months="(job?.months.length ?? 0) > 1" />
      <p v-if="looked.more" class="text-sm text-muted">There is more than is shown. Ask again with a word or a month to narrow it.</p>
      <MailPicks v-if="offers.length" :offers="offers" />
      <div v-if="left" class="flex flex-wrap items-center justify-between gap-3">
        <p class="min-w-0 text-sm text-muted">{{ progress ? 'You can leave this page. Relio keeps going.' : 'Tick the ones to keep. Press one to read it first.' }}</p>
        <UButton :label="progress ?? `Keep ${chosen.length}`" :disabled="!chosen.length" :loading="busy" class="shrink-0" @click="keep" />
      </div>
    </template>
    <template v-else>
      <p class="text-default">{{ !looked.mailboxes && !looked.stuck.length ? 'No mailbox is connected for this person.' : looked.mailboxes ? 'Nothing found.' : '' }}</p>
      <div class="flex flex-wrap gap-2">
        <UButton v-if="!looked.mailboxes && !looked.stuck.length" to="/settings#email" label="Connect a mailbox" />
        <UButton to="/add" label="Add the file" color="neutral" variant="outline" />
      </div>
    </template>
  </section>
</template>
