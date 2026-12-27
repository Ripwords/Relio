<script setup lang="ts">
import { FetchError } from 'ofetch'
import type { PhoneLinkView } from '~~/server/services/phone-links'
import { arrivedWords, openFor, statusWords, type LinkFileStatus } from '~~/shared/phone-link'

type Arrived = NonNullable<PhoneLinkView['files'][number]['document']>

const { personId, year, forName } = defineProps<{ personId: string, year: number, /** Whose records, said when more than one person keeps them here. */ forName?: string }>()
const emit = defineEmits<{ close: [Arrived[]] }>()

const POLL_MS = 2000
/** The address is held only while this is open. The server keeps no copy to show again. */
const link = ref<{ id: string, url: string } | null>(null)
const problem = ref<string | null>(null)
const view = ref<PhoneLinkView | null>(null)
/** What links opened here before this one took in. */
const earlier = ref<Arrived[]>([])

const files = computed(() => view.value?.files ?? [])
const arrived = computed(() => [...earlier.value, ...files.value.flatMap(f => f.document ?? [])])
const ended = computed(() => !problem.value && view.value?.open === false)
const count = computed(() => arrivedWords(files.value.map(f => f.status)))
/** There is a link to end only while a code is showing. */
const showing = computed(() => !!link.value && !problem.value && !ended.value)
const look: Record<LinkFileStatus, { icon: string, tone: string }> = {
  arriving: { icon: 'i-lucide-loader-circle', tone: 'text-muted' },
  added: { icon: 'i-lucide-check', tone: 'text-success' },
  duplicate: { icon: 'i-lucide-copy', tone: 'text-muted' },
  wrong: { icon: 'i-lucide-circle-alert', tone: 'text-error' },
  large: { icon: 'i-lucide-circle-alert', tone: 'text-error' },
  failed: { icon: 'i-lucide-circle-alert', tone: 'text-error' },
  lost: { icon: 'i-lucide-circle-alert', tone: 'text-error' },
}

/** Ends the link at once. Sent in a way that still goes when the page is closing. */
function stop(): void {
  const id = link.value?.id
  link.value = null
  if (id) void $fetch(`/api/phone-links/${id}`, { method: 'DELETE', keepalive: true }).catch(() => {})
}

async function poll(): Promise<void> {
  const id = link.value?.id
  if (!id || view.value?.open === false) return
  try {
    const seen = await $fetch(`/api/phone-links/${id}`)
    if (link.value?.id === id) view.value = seen
  }
  // Gone, or signed out: either way it takes nothing more. A lost connection is tried again.
  catch (error) { if (error instanceof FetchError && error.statusCode !== undefined && view.value && link.value?.id === id) view.value = { ...view.value, open: false } }
}

async function start(): Promise<void> {
  earlier.value = arrived.value
  stop()
  view.value = null
  problem.value = null
  try {
    link.value = await $fetch('/api/phone-links', { method: 'POST', body: { personId, year, origin: window.location.origin } })
    await poll()
  }
  catch (error) { problem.value = problemOf(error) }
}

function finish(): void {
  const all = arrived.value
  stop()
  emit('close', all.filter((d, i) => all.findIndex(o => o.id === d.id) === i))
}

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  void start()
  timer = setInterval(() => { void poll() }, POLL_MS)
  window.addEventListener('pagehide', stop)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  window.removeEventListener('pagehide', stop)
  stop()
})
</script>

<template>
  <UModal title="Add from your phone" :description="showing ? 'Scan with your phone camera, then take a photo or choose files.' : undefined" @update:open="(open: boolean) => { if (!open) finish() }">
    <template #body>
      <div class="flex flex-col items-center gap-3 text-center">
        <UAlert v-if="problem" color="neutral" variant="subtle" icon="i-lucide-circle-alert" :title="problem" class="text-left" />
        <template v-else-if="ended">
          <p class="font-medium text-highlighted">This link has ended.</p>
          <UButton label="Open a new one" icon="i-lucide-qr-code" :color="arrived.length ? 'neutral' : 'primary'" :variant="arrived.length ? 'outline' : 'solid'" @click="start" />
        </template>
        <template v-else-if="link && view">
          <QrCode :text="link.url" />
          <p class="text-sm text-muted">{{ openFor(view.secondsLeft) }}{{ forName ? `, for ${forName}` : '' }}</p>
        </template>
        <USkeleton v-else class="size-60 rounded-xl" />
      </div>
      <ul v-if="files.length" class="mt-4 divide-y divide-default" aria-live="polite">
        <li v-for="file in files" :key="file.id" class="flex items-start justify-between gap-3 py-2">
          <span class="min-w-0 wrap-anywhere">{{ file.name }}</span>
          <span class="flex min-h-6 shrink-0 items-center gap-1.5 text-sm" :class="look[file.status].tone">
            <UIcon :name="look[file.status].icon" class="size-4" :class="{ 'animate-spin': file.status === 'arriving' }" />{{ statusWords[file.status] }}
          </span>
        </li>
      </ul>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-between gap-3">
        <p class="min-w-0 text-sm text-muted">{{ files.length ? count : showing ? 'Closing this ends the link.' : '' }}</p>
        <UButton :label="arrived.length ? 'Done' : showing ? 'Stop' : 'Close'" :color="arrived.length ? 'primary' : 'neutral'" :variant="arrived.length ? 'solid' : 'outline'" class="shrink-0" @click="finish" />
      </div>
    </template>
  </UModal>
</template>
