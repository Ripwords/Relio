<script setup lang="ts">

useHead({ title: 'Chat · Relio' })
const scope = await useScope()
if (!scope.person.value) await navigateTo('/')
const { data: settings } = await useFetch('/api/settings', { key: 'settings' })
const { chatId, isNew, view, error, reload, past, messages, live, busy, status, stopping, text, files, submit, say, retry, stop, startNew, remove } = await useConversation(scope)

const starters = computed(() => [`What else can I claim for ${scope.year.value}?`, 'Check my year', 'Pay less tax', 'My pay changed', 'I have side income'])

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
const lookInMail = useMailLookup()
const fetchMail = (links: string): void => { if (scope.person.value) lookInMail({ personId: scope.person.value.id, text: links }) }
async function following(sending: () => Promise<void>): Promise<void> {
  toEnd()
  await sending()
}

/** Records finds the year it is filed under, and says so when it is in the bin or gone. */
/** A finding is solved in the year that was checked, which may not be the one in view. */
const openYear = (year: number): void => { if (scope.year.value !== year) scope.year.value = year }
const openDocument = (id: string) => navigateTo({ path: '/records', query: { document: id } })
</script>

<template>
  <div v-if="scope.person.value && settings && !settings.reader" class="empty-state">
    <h1 class="text-xl font-semibold">Chat</h1>
    <p class="text-muted">Chat needs an AI service.</p>
    <UButton to="/settings#ai-reading" label="Choose one in Settings" />
  </div>
  <div
    v-else-if="scope.person.value && settings?.reader"
    class="chat-page flex flex-col gap-4"
  >
    <div class="page-head">
      <h1 class="grow text-xl font-semibold text-highlighted">Chat</h1>
      <UButton v-if="others" label="Past chats" color="neutral" variant="ghost" @click="showPast = true" />
      <UButton v-if="!isNew" label="New chat" color="neutral" variant="outline" @click="startNew()" />
      <ScopeBar :scope="scope" :class="others || !isNew ? 'w-full sm:w-auto' : ''" />
    </div>

    <div v-if="error && !isNew && !live" class="grow empty-state">
      <p class="text-muted">{{ missing ? 'This chat may have been deleted.' : 'This chat could not be opened.' }}</p>
      <UButton v-if="!missing" label="Try again" @click="reload()" />
    </div>
    <template v-else>
      <div v-if="isNew && !live" class="flex grow flex-wrap content-center items-center gap-2">
        <h2 class="mb-2 w-full font-semibold text-highlighted">What did you earn or pay for?</h2>
        <UButton label="Add receipts, payslips or insurance statements" icon="i-lucide-paperclip" color="neutral" variant="outline" class="min-w-0 text-left" :ui="{ label: 'text-clip whitespace-normal' }" @click="composer?.pick()" />
        <UButton v-for="words in starters" :key="words" :label="words" color="neutral" variant="outline" class="min-w-0 text-left" :ui="{ label: 'text-clip whitespace-normal' }" :disabled="busy" @click="following(() => say(words))" />
      </div>
      <div v-else ref="log" class="grow space-y-6" role="log" aria-label="Messages" :aria-busy="live">
        <ChatEntry
          v-for="(message, i) in messages" :key="message.id" :message="message" :findings="findings.get(message.id)" :view="view" :person-id="scope.person.value.id" :year="scope.year.value"
          :writing="live && i === messages.length - 1" @open="openDocument" @year="openYear"
        />
        <div v-if="canRetry" class="flex flex-wrap items-center gap-3">
          <p v-if="messages.at(-1)?.role === 'user'" class="text-sm text-muted">No reply came.</p>
          <UButton label="Try again" color="neutral" variant="outline" @click="following(retry)" />
        </div>
      </div>

      <div class="sticky bottom-(--nav-height) z-[5] bg-(--canvas) pb-3">
        <UButton v-if="!atEnd && messages.length" icon="i-lucide-arrow-down" color="neutral" variant="outline" aria-label="Go to the latest message" class="absolute -top-12 right-0" @click="toEnd()" />
        <p class="py-1 text-sm text-muted empty:py-0" role="status">{{ status }}</p>
        <ChatComposer ref="composer" v-model:text="text" v-model:files="files" :busy="busy" :stopping="stopping" :service="isNew && !live ? settings.reader.name : null" @send="following(submit)" @stop="stop" @fetch="fetchMail" />
      </div>
    </template>

    <PastChats v-model:open="showPast" :chats="past ?? []" :current="chatId" @remove="removeChat" />
  </div>
</template>
