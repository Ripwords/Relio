<script setup lang="ts">
import type { DocumentItem } from '~~/server/services/documents'

useHead({ title: 'Chat · Relio' })
const scope = await useScope()
if (!scope.person.value) await navigateTo('/')
const { data: settings } = await useFetch('/api/settings', { key: 'settings' })
const { chatId, isNew, view, error, reload, past, messages, live, busy, status, stopping, text, files, submit, say, retry, stop, startNew, remove } = await useConversation(scope)

const starters = computed(() => [`What else can I claim for ${scope.year.value}?`, 'My pay changed', 'I have side income'])

const findings = computed(() => findingsOf(messages.value))
const others = computed(() => past.value?.some(c => c.id !== chatId.value))
const showPast = ref(false)
async function removeChat(id: string): Promise<void> {
  await remove(id)
  if (!others.value) showPast.value = false
}
const missing = computed(() => error.value?.statusCode === 404)
/** The last reply failed, or never came because the server restarted. */
const canRetry = computed(() => !busy.value && !!view.value && (messages.value.at(-1)?.role === 'user' || !!messages.value.at(-1)?.metadata?.problem))

const log = useTemplateRef('log')
/** Null until the last question has a reply. */
function exchange(): Exchange | null {
  const [question, reply] = [...log.value?.querySelectorAll('[data-role]') ?? []].slice(-2)
  if (!(question instanceof HTMLElement) || !(reply instanceof HTMLElement) || reply.dataset.role !== 'assistant') return null
  return { question: question.getBoundingClientRect().top, reply: reply.getBoundingClientRect().top }
}
const { atEnd, toEnd, restart } = useFollowEnd(() => [messages.value, status.value], exchange)
watch(chatId, restart, { flush: 'sync' })
const composer = useTemplateRef('composer')
async function following(sending: () => Promise<void>): Promise<void> {
  toEnd()
  await sending()
}

const toast = useToast()
async function openDocument(id: string): Promise<void> {
  const problem = (title: string) => toast.add({ title, color: 'error', icon: 'i-lucide-circle-alert' })
  try {
    // It can be filed under any year, and the chat does not say which.
    const found = (await $fetch<DocumentItem[]>(`/api/documents?person=${scope.person.value?.id}`)).find(d => d.id === id)
    if (!found) return void problem('This document is in the bin or was deleted.')
    scope.year.value = found.year
    await navigateTo({ path: '/records', query: { document: id } })
  }
  catch (e) { problem(problemOf(e)) }
}
</script>

<template>
  <div v-if="scope.person.value && settings && !settings.reader" class="space-y-4 py-10 text-center">
    <h1 class="sr-only">Chat</h1>
    <p class="text-muted">Chat needs an AI service.</p>
    <UButton to="/settings#ai-reading" label="Choose one in Settings" />
  </div>
  <div
    v-else-if="scope.person.value && settings?.reader"
    class="mb-[calc(env(safe-area-inset-bottom)-63px)] flex min-h-[calc(100dvh-138px-env(safe-area-inset-bottom))] flex-col gap-5 sm:-mb-18 sm:min-h-[calc(100dvh-81px)]"
  >
    <div class="flex flex-wrap items-center gap-x-2 gap-y-3">
      <h1 class="grow text-xl font-semibold text-highlighted">Chat</h1>
      <UButton v-if="others" label="Past chats" color="neutral" variant="ghost" @click="showPast = true" />
      <UButton v-if="!isNew" label="New chat" color="neutral" variant="outline" @click="startNew()" />
      <ScopeBar :scope="scope" :class="others || !isNew ? 'w-full sm:w-auto' : ''" />
    </div>

    <div v-if="error && !isNew && !live" class="grow space-y-4 py-10 text-center">
      <p class="text-muted">{{ missing ? 'This chat may have been deleted.' : 'This chat could not be opened.' }}</p>
      <UButton v-if="!missing" label="Try again" @click="reload()" />
    </div>
    <template v-else>
      <div v-if="isNew && !live" class="flex grow flex-col items-start justify-end gap-3">
        <h2 class="font-medium text-highlighted">What did you earn or pay for?</h2>
        <UButton label="Add receipts, payslips or insurance statements" icon="i-lucide-paperclip" color="neutral" variant="outline" class="text-left" :ui="{ label: 'text-clip whitespace-normal' }" @click="composer?.pick()" />
        <UButton v-for="words in starters" :key="words" :label="words" color="neutral" variant="outline" class="text-left" :ui="{ label: 'text-clip whitespace-normal' }" :disabled="busy" @click="following(() => say(words))" />
      </div>
      <div v-else ref="log" class="grow space-y-6" role="log" aria-label="Messages" :aria-busy="live">
        <ChatEntry
          v-for="(message, i) in messages" :key="message.id" :message="message" :findings="findings.get(message.id)" :view="view" :person-id="scope.person.value.id" :year="scope.year.value"
          :writing="live && i === messages.length - 1" @open="openDocument"
        />
        <div v-if="canRetry" class="flex flex-wrap items-center gap-3">
          <p v-if="messages.at(-1)?.role === 'user'" class="text-sm text-muted">No reply came.</p>
          <UButton label="Try again" color="neutral" variant="outline" @click="following(retry)" />
        </div>
      </div>

      <div class="sticky bottom-[calc(57px+env(safe-area-inset-bottom))] z-[5] bg-default pb-4 sm:bottom-0">
        <UButton v-if="!atEnd && messages.length" icon="i-lucide-arrow-down" color="neutral" variant="outline" aria-label="Go to the latest message" class="absolute -top-10 right-0" @click="toEnd()" />
        <p class="min-h-7 text-sm text-muted" role="status">{{ status }}</p>
        <ChatComposer ref="composer" v-model:text="text" v-model:files="files" :busy="busy" :stopping="stopping" :service="isNew && !live ? settings.reader.name : null" @send="following(submit)" @stop="stop" />
      </div>
    </template>

    <PastChats v-model:open="showPast" :chats="past ?? []" :current="chatId" @remove="removeChat" />
  </div>
</template>
