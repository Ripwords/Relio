<script setup lang="ts">
import type { ChatMessage, ChatView } from '~~/shared/chat'
import { piecesOf, webmailOf } from '~~/shared/mail-link'
import { saysSomething } from '~~/shared/statements'
import type { Findings } from '~/utils/chat'

const { message, findings, view, writing } = defineProps<{
  message: ChatMessage
  findings: Findings | undefined
  view: ChatView | null
  personId: string
  year: number
  /** Still being written, so a card without a state is new, not removed. */
  writing: boolean
}>()
const emit = defineEmits<{ open: [documentId: string], year: [year: number] }>()
const words = computed(() => wordsIn(message))
/** What the person typed, with a link to an email shown by a short name: the address is long and says nothing to read. */
const pieces = computed(() => piecesOf(words.value))
const claims = computed(() => (findings?.claims ?? []).filter(c => !writing || view?.claims.some(s => s.id === c.claimId)))
/** The premium statements this reply read, as they stand now. Each is said under the last reply that read it. */
const statements = computed(() => (view?.statements ?? []).filter(s => findings?.documents.includes(s.documentId) && saysSomething(s)))
/** A line the live statement says is not said a second time as it stood when it was read. */
const notCounted = computed(() => (findings?.notCounted ?? []).filter(n => !n.documentId || !view?.statements.some(s => s.documentId === n.documentId)))
const incomes = computed(() => (findings?.incomes ?? []).flatMap(id => view?.incomes.find(i => i.id === id) ?? []))
</script>

<template>
  <div v-if="message.role === 'user'" data-role="user" class="flex flex-col items-end gap-2">
    <span class="sr-only">You said</span>
    <p v-if="words" class="max-w-[85%] rounded-2xl rounded-br-sm bg-(--tint) px-4 py-2 whitespace-pre-wrap wrap-anywhere"><template v-for="(piece, i) in pieces" :key="i"><template v-if="'text' in piece">{{ piece.text }}</template><a v-else-if="piece.mail" :href="piece.link" :title="piece.link" target="_blank" rel="noopener noreferrer" class="inline-flex max-w-full items-center gap-1 rounded-md bg-default px-1.5 align-bottom text-highlighted underline-offset-2 hover:underline"><UIcon name="i-lucide-mail" class="size-4 shrink-0" /><span class="min-w-0 truncate">Email link · {{ webmailOf(piece.link) }}</span></a><template v-else>{{ piece.link }}</template></template></p>
    <ul v-if="message.metadata?.documents?.length" class="flex max-w-full flex-wrap justify-end gap-2">
      <li v-for="file in message.metadata.documents" :key="file.id" class="max-w-full">
        <UButton :label="file.fileName" icon="i-lucide-file" color="neutral" variant="outline" class="max-w-full" :aria-label="`Open ${file.fileName}`" @click="emit('open', file.id)" />
      </li>
    </ul>
  </div>
  <div v-else data-role="assistant" class="space-y-3">
    <span class="flex items-center gap-2 text-sm font-semibold text-primary"><img src="/favicon.svg" width="20" height="20" alt="">Relio</span>
    <p v-if="words" class="max-w-prose whitespace-pre-wrap wrap-anywhere">{{ words }}</p>
    <ChatClaims v-if="claims.length || notCounted.length || statements.length" :person-id="personId" :year="year" :claims="claims" :states="view?.claims ?? []" :not-counted="notCounted" :statements="statements" />
    <ChatIncome v-if="incomes.length" :incomes="incomes" />
    <ChatFetched v-for="(result, i) in findings?.fetched" :key="`f${i}`" :result="result" :states="writing ? null : view?.emails ?? []" />
    <ChatMail v-for="(result, i) in findings?.searches" :key="`m${i}`" :result="result" :states="view?.emails ?? []" :person-id="personId" />
    <ChatSavings v-for="(result, i) in findings?.savings" :key="`s${i}`" :result="result" @open="y => emit('year', y)" />
    <ChatChecks v-for="(result, i) in findings?.checks" :key="i" :result="result" @open="y => emit('year', y)" />
    <p v-for="line in findings?.unread" :key="line" class="text-sm text-muted wrap-anywhere">{{ line }}</p>
    <p v-if="message.metadata?.stopped" class="text-sm text-muted">You stopped this reply.</p>
    <p v-else-if="message.metadata?.problem" class="text-sm text-error">{{ message.metadata.problem }}</p>
  </div>
</template>
