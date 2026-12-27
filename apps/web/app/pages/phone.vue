<script setup lang="ts">
import { FetchError } from 'ofetch'
import { FILE_NAME_HEADER, LINK_BUSY_STATUS, LINK_HEADER, notSendable, sentWords, tokenIn } from '~~/shared/phone-link'

// Opened by scanning a code, by someone who is not signed in. It can only send files.
definePageMeta({ layout: 'bare' })
useHead({ title: 'Add to Relio', meta: [{ name: 'referrer', content: 'no-referrer' }] })

interface Item { key: number, file: File, name: string, state: 'waiting' | 'sending' | 'sent' | 'failed', progress: number, problem: string | null, again: boolean }

/** The same limit the server has, so a file that cannot be kept is not sent first. */
const MAX_BYTES = 25 * 1024 * 1024
const KEPT = 'relio-link'
const CHECK_MS = 15_000
/** How long it waits, and how often, for another file on the same link to finish arriving. */
const BUSY_WAIT_MS = 2000
const BUSY_TRIES = 15

const token = ref<string | null>(null)
const state = ref<'opening' | 'open' | 'ended' | 'unreachable'>('opening')
const items = ref<Item[]>([])
const sending = ref(false)
const summary = computed(() => {
  const count = (...states: Item['state'][]): number => items.value.filter(i => states.includes(i.state)).length
  return sentWords({ sent: count('sent'), notSent: count('failed'), left: count('waiting', 'sending') })
})
/** Ones that did not get through, and may if sent again. */
const retryable = computed(() => items.value.filter(i => i.state === 'failed' && i.again))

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
    const useless = notSendable(item.file.size, MAX_BYTES)
    if (useless) {
      Object.assign(item, { state: 'failed', problem: useless })
      continue
    }
    Object.assign(item, { state: 'sending', progress: 0, problem: null })
    let { status, message } = await post(item, token.value)
    // Another phone on the same link, or a file of this one's that was cut off: it clears by itself.
    for (let tries = 1; status === LINK_BUSY_STATUS && tries < BUSY_TRIES && token.value; tries++) {
      item.state = 'waiting'
      await new Promise(resolve => setTimeout(resolve, BUSY_WAIT_MS))
      if (!token.value) break
      Object.assign(item, { state: 'sending', progress: 0 })
      ;({ status, message } = await post(item, token.value))
    }
    if (status === 200) item.state = 'sent'
    else if (status === LINK_BUSY_STATUS) Object.assign(item, { state: 'failed', problem: 'Not sent', again: true })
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
function again(): void {
  for (const item of retryable.value) Object.assign(item, { state: 'waiting', again: false })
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
  <div class="flex flex-col gap-6">
    <h1 class="text-2xl font-semibold text-highlighted">Add to Relio</h1>

    <section v-if="state === 'open'" class="space-y-3">
      <UButton :label="items.length ? 'Take another photo' : 'Take a photo'" icon="i-lucide-camera" size="xl" block class="min-h-12" @click="camera?.click()" />
      <UButton :label="items.length ? 'Choose more files' : 'Choose files'" icon="i-lucide-upload" size="xl" block color="neutral" variant="outline" class="min-h-12" @click="picker?.click()" />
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
      <p class="text-muted">Relio could not be reached. Check your connection.</p>
      <UButton label="Try again" size="xl" block color="neutral" variant="outline" class="min-h-12" @click="check" />
    </section>
    <div v-else class="space-y-3" role="status" aria-label="Opening"><USkeleton class="h-12" /><USkeleton class="h-12" /></div>

    <section v-if="items.length">
      <div class="flex min-h-11 items-center justify-between gap-3">
        <h2 class="min-w-0 text-sm font-medium text-muted" aria-live="polite">{{ summary }}</h2>
        <!-- One for all of them, not one a row. -->
        <UButton v-if="retryable.length && !sending && state !== 'ended'" label="Try again" icon="i-lucide-rotate-cw" color="neutral" variant="outline" class="min-h-11 shrink-0" @click="again" />
      </div>
      <ul class="divide-y divide-default">
        <li v-for="item in items" :key="item.key" class="py-3">
          <div class="flex items-start justify-between gap-3">
            <span class="min-w-0 wrap-anywhere">{{ item.name }}</span>
            <span v-if="item.state === 'sent'" class="flex min-h-6 shrink-0 items-center gap-1.5 text-sm text-success"><UIcon name="i-lucide-check" class="size-5" />Sent</span>
            <span v-else-if="item.state === 'sending'" class="flex min-h-6 shrink-0 items-center text-sm text-muted tabular-nums">{{ item.progress }}%</span>
            <span v-else-if="item.state === 'waiting'" class="flex min-h-6 shrink-0 items-center text-sm text-muted">Waiting</span>
          </div>
          <UProgress v-if="item.state === 'sending'" :model-value="item.progress" :max="100" class="mt-2" :aria-label="`Sending ${item.name}`" />
          <p v-if="item.state === 'failed'" class="mt-1 flex items-start gap-1.5 text-sm text-error"><UIcon name="i-lucide-circle-alert" class="mt-0.5 size-4 shrink-0" />{{ item.problem }}</p>
        </li>
      </ul>
    </section>
  </div>
</template>
