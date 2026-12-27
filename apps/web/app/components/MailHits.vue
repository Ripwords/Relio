<script setup lang="ts">
import type { Hit } from '~~/server/services/mail-search'
import { monthName } from '~~/shared/months'

/** The emails a search found, each with a tick box and its words one press away. Used wherever a search is shown. */
const { hits, personId } = defineProps<{
  hits: Hit[]
  personId: string
  busy?: boolean
  /** The list came from links: each row then says which mailbox it is in. */
  byLink?: boolean
  /** Several months were looked for: each row then says which. */
  manyMonths?: boolean
}>()
const emit = defineEmits<{ /** A kept email's file was opened in Records. */ open: [] }>()
const ticked = defineModel<Set<string>>('ticked', { required: true })

function tick(hit: Hit, on: boolean): void {
  const next = new Set(ticked.value)
  if (on) next.add(hitKey(hit))
  else next.delete(hitKey(hit))
  ticked.value = next
}

/** What an email says, fetched only when someone asks to see it. */
const shown = ref<{ key: string, text?: string, files?: { name: string, locked: boolean }[], problem?: string }>()
async function peek(hit: Hit): Promise<void> {
  const key = hitKey(hit)
  if (shown.value?.key === key) return void (shown.value = undefined)
  shown.value = { key }
  try {
    const mail = await send<{ text: string, files: { name: string, locked: boolean }[] }>('/api/emails/peek', 'POST', { person: personId, ref: hit.ref })
    if (shown.value?.key === key) shown.value = { key, ...mail }
  }
  catch (error) { if (shown.value?.key === key) shown.value = { key, problem: problemOf(error) } }
}
const note = (hit: Hit): string | null => hit.state === 'aside' ? 'Set aside earlier' : hit.state === 'kept' ? 'Already in Records' : hit.state === 'waiting' ? 'Waiting on your list' : null
</script>

<template>
  <ul class="divide-y divide-default" aria-label="Emails found">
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
        <UButton v-if="hit.state === 'kept' && hit.documentId" :to="{ path: '/records', query: { document: hit.documentId } }" label="Open" color="neutral" variant="outline" class="mt-2 shrink-0" @click="emit('open')" />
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
</template>
