<script setup lang="ts">
import type { EmailState, FetchResult } from '~~/shared/chat'

/** The emails the chat fetched from links the person pasted: what each was read as, and the way back. */
const { result, states } = defineProps<{ result: FetchResult, /** How those emails stand now. Null while the reply is being written. */ states: EmailState[] | null }>()
const { undo, busy } = useEmailDecisions()
/** Kept by this reply and still kept: only then is there something to undo. */
const kept = (findId: string | null): boolean => !!findId && (states === null || states.some(s => s.id === findId && s.status === 'kept'))
const emails = computed(() => result.links.flatMap(l => l.emails))
const undoable = computed(() => emails.value.flatMap(e => kept(e.findId) ? [e.findId!] : []))
const offers = computed(() => undoable.value.length ? result.offers : [])
</script>

<template>
  <section class="panel space-y-3" aria-label="Emails fetched">
    <template v-for="(link, i) in result.links" :key="i">
      <div v-if="link.problem" class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p class="min-w-0 text-default">{{ link.problem }}</p>
        <UButton v-if="link.action === 'connect'" to="/settings#email" label="Connect a mailbox" color="neutral" variant="outline" class="shrink-0" />
        <UButton v-else-if="link.action === 'password'" to="/settings#email" label="Enter the password" color="neutral" variant="outline" class="shrink-0" />
      </div>
      <div v-for="email in link.emails" :key="email.findId ?? email.documentId ?? email.subject" class="space-y-2">
        <div class="flex items-start gap-2">
          <UIcon :name="email.state === 'kept' && !kept(email.findId) ? 'i-lucide-undo-2' : email.locked ? 'i-lucide-lock' : 'i-lucide-check'" class="mt-1 size-5 shrink-0" :class="email.state === 'kept' && !kept(email.findId) ? 'text-muted' : 'text-success'" />
          <div class="min-w-0 grow">
            <p class="text-highlighted wrap-anywhere">{{ email.state === 'kept' && !kept(email.findId) ? 'Put back on your email list.' : email.readAs }}</p>
            <p class="text-sm text-muted wrap-anywhere">{{ [email.state === 'already' ? 'Already in Records' : null, email.sender, email.subject || 'No subject', day(email.sentOn)].filter(Boolean).join(' · ') }}</p>
          </div>
        </div>
        <div v-if="email.state === 'already' || kept(email.findId)" class="flex flex-wrap gap-2 pl-7">
          <UButton v-if="email.received" to="/income#received" label="Say what it is" />
          <UButton v-if="email.documentId" :to="{ path: '/records', query: { document: email.documentId } }" :label="email.locked ? 'Enter the password' : 'Open'" :color="email.locked ? 'primary' : 'neutral'" :variant="email.locked ? 'solid' : 'outline'" />
          <UButton v-if="kept(email.findId)" label="Undo" color="neutral" variant="ghost" :loading="busy" @click="undo([email.findId!])" />
        </div>
      </div>
    </template>
    <MailPicks v-if="offers.length" :offers="offers" />
  </section>
</template>
