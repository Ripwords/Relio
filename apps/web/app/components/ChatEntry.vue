<script setup lang="ts">
import type { ChatMessage, ChatView } from '~~/shared/chat'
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
const claims = computed(() => (findings?.claims ?? []).filter(c => !writing || view?.claims.some(s => s.id === c.claimId)))
const incomes = computed(() => (findings?.incomes ?? []).flatMap(id => view?.incomes.find(i => i.id === id) ?? []))
</script>

<template>
  <div v-if="message.role === 'user'" data-role="user" class="flex flex-col items-end gap-2">
    <span class="sr-only">You said</span>
    <p v-if="words" class="max-w-[85%] rounded-2xl rounded-br-sm bg-(--tint) px-4 py-2 whitespace-pre-wrap wrap-anywhere">{{ words }}</p>
    <ul v-if="message.metadata?.documents?.length" class="flex max-w-full flex-wrap justify-end gap-2">
      <li v-for="file in message.metadata.documents" :key="file.id" class="max-w-full">
        <UButton :label="file.fileName" icon="i-lucide-file" color="neutral" variant="outline" class="max-w-full" :aria-label="`Open ${file.fileName}`" @click="emit('open', file.id)" />
      </li>
    </ul>
  </div>
  <div v-else data-role="assistant" class="space-y-3">
    <span class="flex items-center gap-2 text-sm font-semibold text-primary"><img src="/favicon.svg" width="20" height="20" alt="">Relio</span>
    <p v-if="words" class="max-w-prose whitespace-pre-wrap wrap-anywhere">{{ words }}</p>
    <ChatClaims v-if="claims.length || findings?.notCounted.length" :person-id="personId" :year="year" :claims="claims" :states="view?.claims ?? []" :not-counted="findings?.notCounted ?? []" />
    <ChatIncome v-if="incomes.length" :incomes="incomes" />
    <ChatSavings v-for="(result, i) in findings?.savings" :key="`s${i}`" :result="result" @open="y => emit('year', y)" />
    <ChatChecks v-for="(result, i) in findings?.checks" :key="i" :result="result" @open="y => emit('year', y)" />
    <p v-for="line in findings?.unread" :key="line" class="text-sm text-muted wrap-anywhere">{{ line }}</p>
    <p v-if="message.metadata?.stopped" class="text-sm text-muted">You stopped this reply.</p>
    <p v-else-if="message.metadata?.problem" class="text-sm text-error">{{ message.metadata.problem }}</p>
  </div>
</template>
