<script setup lang="ts">
import { FetchError } from 'ofetch'
import { FILE_NAME_HEADER, LINK_HEADER, tokenIn } from '~~/shared/phone-link'

// Opened by scanning a code, by someone who is not signed in. It can only send files.
definePageMeta({ layout: 'bare' })
useHead({ title: 'Add to Relio', meta: [{ name: 'referrer', content: 'no-referrer' }] })

interface Item { key: number, file: File, name: string, state: 'waiting' | 'sending' | 'sent' | 'failed', progress: number, problem: string | null, again: boolean }

/** The same limit the server has, so a file that cannot be kept is not sent first. */
const MAX_BYTES = 25 * 1024 * 1024
const KEPT = 'relio-link'
const CHECK_MS = 15_000

const token = ref<string | null>(null)
const state = ref<'opening' | 'open' | 'ended' | 'unreachable'>('opening')
const items = ref<Item[]>([])
const sending = ref(false)
const sentCount = computed(() => items.value.filter(i => i.state === 'sent').length)
const summary = computed(() => {
  const waiting = items.value.filter(i => i.state === 'waiting' || i.state === 'sending').length
  return waiting ? `Sending ${items.value.length - waiting + 1} of ${items.value.length}` : `${sentCount.value} sent`
})

function end(): void {
  state.value = 'ended'
  token.value = null
  try { sessionStorage.removeItem(KEPT) }
  catch { /* Nothing was kept. */ }
  for (const item of items.value) if (item.state === 'waiting' || item.state === 'sending') Object.assign(item, { state: 'failed', problem: 'Not sent', again: false })
}

async function check(): Promise<void> {
  if (!token.value) return end()
  try {
    await $fetch('/api/from-phone/check', { method: 'POST', headers: { [LINK_HEADER]: token.value } })
    state.value = 'open'
  }
  catch (error) {
    if (error instanceof FetchError && error.statusCode === 410) end()
    else if (state.value === 'opening') state.value = 'unreachable'
  }
}

function messageIn(text: string): string | null {
  try {
    const data: unknown = JSON.parse(text)
    return typeof data === 'object' && data !== null && 'statusMessage' in data && typeof data.statusMessage === 'string' ? data.statusMessage : null
  }
  catch { return null }
}

/** Sent the old way, because it is the one that says how much has gone. */
function post(item: Item, link: string): Promise<{ status: number, message: string | null }> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest()
    request.open('POST', '/api/from-phone')
    request.setRequestHeader(LINK_HEADER, link)
    request.setRequestHeader(FILE_NAME_HEADER, encodeURIComponent(item.name.slice(0, 100)))
    request.upload.onprogress = (event) => { if (event.lengthComputable) item.progress = Math.round(event.loaded / event.total * 100) }
    request.onload = () => { resolve({ status: request.status, message: messageIn(request.responseText) }) }
    request.onerror = request.onabort = request.ontimeout = () => { resolve({ status: 0, message: null }) }
    const body = new FormData()
    body.append('file', item.file, item.name)
    request.send(body)
  })
}

/** One after another, so a slow connection never has to carry several at once. */
async function sendAll(): Promise<void> {
  if (sending.value) return
  sending.value = true
  for (let item = items.value.find(i => i.state === 'waiting'); item && token.value; item = items.value.find(i => i.state === 'waiting')) {
    if (item.file.size > MAX_BYTES) {
      Object.assign(item, { state: 'failed', problem: 'Larger than 25 MB' })
      continue
    }
    Object.assign(item, { state: 'sending', progress: 0, problem: null })
    const { status, message } = await post(item, token.value)
    if (status === 200) item.state = 'sent'
    else if (status === 410) end()
    else Object.assign(item, { state: 'failed', problem: status && status < 500 ? message ?? 'Not sent' : 'Not sent', again: !status || status >= 500 })
  }
  sending.value = false
}

let nextKey = 0
function picked(event: Event): void {
  const input = event.target as HTMLInputElement
  // Kept as they are: wrapped for the page, a file can no longer be sent.
  for (const file of input.files ?? []) items.value.push({ key: nextKey++, file: markRaw(file), name: file.name || 'Photo', state: 'waiting', progress: 0, problem: null, again: false })
  input.value = ''
  void sendAll()
}
function again(item: Item): void {
  Object.assign(item, { state: 'waiting', again: false })
  void sendAll()
}

const camera = useTemplateRef('camera')
const picker = useTemplateRef('picker')
const look = (): void => { if (document.visibilityState === 'visible' && !sending.value && state.value !== 'ended') void check() }
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  const fresh = tokenIn(window.location.hash)
  try {
    if (fresh) sessionStorage.setItem(KEPT, fresh)
    token.value = fresh ?? tokenIn(`#${sessionStorage.getItem(KEPT) ?? ''}`)
  }
  catch { token.value = fresh }
  // Out of the address bar, so the link is not left in this phone's history.
  if (fresh) window.history.replaceState(window.history.state, '', window.location.pathname)
  void check()
  timer = setInterval(look, CHECK_MS)
  document.addEventListener('visibilitychange', look)
})
onBeforeUnmount(() => {
  clearInterval(timer)
  document.removeEventListener('visibilitychange', look)
})
</script>

<template>
  <div class="flex min-h-[calc(100dvh-5rem)] flex-col gap-6">
    <h1 class="text-2xl font-semibold text-highlighted">Add to Relio</h1>

    <section v-if="state === 'open'" class="space-y-3">
      <UButton :label="items.length ? 'Take another photo' : 'Take a photo'" icon="i-lucide-camera" size="xl" block @click="camera?.click()" />
      <UButton :label="items.length ? 'Choose more files' : 'Choose files'" icon="i-lucide-upload" size="xl" block color="neutral" variant="outline" @click="picker?.click()" />
      <p class="text-sm text-muted">Photos and PDFs, up to 25 MB each.</p>
      <input ref="camera" type="file" accept="image/*" capture="environment" class="hidden" aria-label="Take a photo" @change="picked">
      <input ref="picker" type="file" accept="image/jpeg,image/png,image/heic,image/heif,application/pdf,.heic,.heif" multiple class="hidden" aria-label="Choose files" @change="picked">
    </section>
    <section v-else-if="state === 'ended'" class="flex items-start gap-3" role="status">
      <UIcon name="i-lucide-link-2-off" class="mt-1 size-6 shrink-0 text-muted" />
      <div>
        <p class="text-lg font-medium text-highlighted">This link has ended.</p>
        <p class="text-muted">Open a new one on your computer.</p>
      </div>
    </section>
    <section v-else-if="state === 'unreachable'" class="space-y-3">
      <p class="text-muted">Relio could not be reached. Use the same network as your computer.</p>
      <UButton label="Try again" size="xl" block color="neutral" variant="outline" @click="check" />
    </section>
    <p v-else class="text-muted">Opening</p>

    <section v-if="items.length">
      <h2 class="text-sm font-medium text-muted" aria-live="polite">{{ summary }}</h2>
      <ul class="mt-1 divide-y divide-default">
        <li v-for="item in items" :key="item.key" class="py-3">
          <div class="flex items-center justify-between gap-3">
            <span class="min-w-0 truncate">{{ item.name }}</span>
            <span v-if="item.state === 'sent'" class="flex shrink-0 items-center gap-1.5 text-sm text-success"><UIcon name="i-lucide-check" class="size-5" />Sent</span>
            <span v-else-if="item.state === 'sending'" class="shrink-0 text-sm text-muted tabular-nums">{{ item.progress }}%</span>
            <span v-else-if="item.state === 'waiting'" class="shrink-0 text-sm text-muted">Waiting</span>
            <UButton v-else-if="item.again" label="Try again" color="neutral" variant="outline" class="shrink-0" @click="again(item)" />
          </div>
          <UProgress v-if="item.state === 'sending'" :model-value="item.progress" :max="100" class="mt-2" :aria-label="`Sending ${item.name}`" />
          <p v-if="item.state === 'failed'" class="mt-1 flex items-start gap-1.5 text-sm text-error"><UIcon name="i-lucide-circle-alert" class="mt-0.5 size-4 shrink-0" />{{ item.problem }}</p>
        </li>
      </ul>
    </section>
  </div>
</template>
