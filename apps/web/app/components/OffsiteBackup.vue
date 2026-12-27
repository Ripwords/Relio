<script setup lang="ts">
import { OFFSITE_GUIDE, OFFSITE_NAMES, offsiteLine, type OffsiteProvider } from '../../shared/offsite'

/**
 * Who: the person who looks after the household's records. Job: keep a copy of the backup somewhere
 * other than this server. Steps: choose where, sign in or paste keys, and Relio sends a test file.
 */
const { data: settings, refresh } = await useFetch('/api/settings', { key: 'settings' })
const { act, busy } = useAct()
const confirm = useConfirm()
const offsite = computed(() => settings.value?.offsite)

/** The step in view while connecting. Null shows the choices, or the line once connected. */
const step = ref<OffsiteProvider | null>(null)
const now = ref(new Date())
const line = computed(() => offsite.value ? offsiteLine(offsite.value, now.value) : null)
const name = computed(() => {
  const d = offsite.value?.destination
  return d ? d.provider === 's3' ? d.detail ?? 'your storage' : OFFSITE_NAMES[d.provider] : ''
})

// While a test file or the first copy is on its way, the line follows it.
let watching: ReturnType<typeof setInterval> | undefined
watch(() => line.value?.tone === 'waiting' && !offsite.value?.inEnv, (waiting) => {
  clearInterval(watching)
  if (waiting && import.meta.client) watching = setInterval(() => { now.value = new Date(); void refresh() }, 3000)
}, { immediate: true })

const google = ref<{ userCode: string, address: string } | null>(null)
const googleEnded = ref<'denied' | 'expired' | null>(null)
let asking: ReturnType<typeof setTimeout> | undefined
function stopGoogle(): void {
  clearTimeout(asking)
  google.value = null
}
async function askGoogle(): Promise<void> {
  try {
    const answer = await $fetch('/api/offsite/google-poll', { method: 'POST' })
    if (!google.value) return
    if (answer.state === 'pending') { asking = setTimeout(askGoogle, answer.interval * 1000); return }
    stopGoogle()
    if (answer.state === 'approved') { step.value = null; await refresh() }
    else googleEnded.value = answer.state === 'denied' ? 'denied' : 'expired'
  }
  // A dropped connection is not the end of the sign-in.
  catch { if (google.value) asking = setTimeout(askGoogle, 5000) }
}
async function startGoogle(): Promise<void> {
  stopGoogle()
  googleEnded.value = null
  step.value = 'google'
  await act(async () => {
    const shown = await $fetch('/api/offsite/google', { method: 'POST' })
    google.value = shown
    asking = setTimeout(askGoogle, shown.interval * 1000)
  })
}

const dropboxCode = ref('')
const s3 = reactive({ endpoint: '', bucket: '', keyId: '', secretKey: '', region: '' })
async function connect(run: () => Promise<unknown>): Promise<void> {
  if (!await act(run)) return
  step.value = null
  dropboxCode.value = ''
  s3.secretKey = ''
}
const connectDropbox = (): Promise<void> => connect(() => send('/api/offsite/dropbox', 'POST', { code: dropboxCode.value }))
const connectS3 = (): Promise<void> => connect(() => send('/api/offsite/s3', 'POST', { ...s3, region: s3.region.trim() || null }))

function choose(provider: OffsiteProvider): void {
  if (provider === 'google') void startGoogle()
  else step.value = provider
}
function back(): void {
  stopGoogle()
  step.value = null
}
const sendTest = (): Promise<boolean> => act(() => send('/api/offsite/test', 'POST'))
async function disconnect(): Promise<void> {
  if (await confirm(`Disconnect ${name.value}?`, `Relio stops sending copies there. The copies already in ${name.value} stay until you delete them yourself.`, 'Disconnect')) await act(() => send('/api/offsite', 'DELETE'), 'Disconnected')
}
onBeforeUnmount(() => { clearInterval(watching); clearTimeout(asking) })

const choices = computed(() => [
  { provider: 'google' as const, hint: 'Sign in with a short code', ready: offsite.value?.providers.google ?? false },
  { provider: 'dropbox' as const, hint: 'Sign in and paste a code', ready: Boolean(offsite.value?.providers.dropboxAddress) },
  { provider: 's3' as const, hint: 'Backblaze B2, Cloudflare R2 or any S3 storage', ready: true },
])
const tones = { ok: { icon: 'i-lucide-cloud-check', class: 'text-success' }, waiting: { icon: 'i-lucide-loader-circle', class: 'animate-spin text-muted' }, problem: { icon: 'i-lucide-circle-alert', class: 'text-error' } } as const
</script>

<template>
  <div v-if="offsite" class="mt-4">
    <div v-if="step" class="space-y-4 rounded-xl bg-elevated p-4">
      <div class="flex items-center justify-between gap-3">
        <h3 class="min-w-0 font-medium text-highlighted">{{ OFFSITE_NAMES[step] }}</h3>
        <UButton label="Back" color="neutral" variant="ghost" class="shrink-0" @click="back" />
      </div>

      <template v-if="step === 'google'">
        <ol v-if="google" class="list-decimal space-y-3 pl-5">
          <li>On any device, open <a :href="google.address" target="_blank" rel="noopener" class="font-medium text-primary underline wrap-anywhere">{{ google.address.replace(/^https:\/\/(www\.)?/, '') }}</a>.</li>
          <li>
            Enter this code:
            <CopyField :value="google.userCode" label="Code" class="mt-2" />
          </li>
          <li class="text-muted" aria-live="polite">Press Allow. This page moves on by itself.</li>
        </ol>
        <div v-else-if="googleEnded" class="space-y-3">
          <p>{{ googleEnded === 'denied' ? 'The sign-in was refused.' : 'The code ran out.' }}</p>
          <UButton label="Get a new code" :loading="busy" @click="startGoogle" />
        </div>
        <p v-else-if="busy" class="text-muted">Asking Google for a code…</p>
        <UButton v-else label="Get a code" @click="startGoogle" />
      </template>

      <form v-else-if="step === 'dropbox'" class="space-y-4" @submit.prevent="connectDropbox">
        <ol class="list-decimal space-y-3 pl-5">
          <li>
            <UButton :to="offsite.providers.dropboxAddress ?? undefined" target="_blank" external label="Open Dropbox" trailing-icon="i-lucide-external-link" color="neutral" variant="outline" />
          </li>
          <li>Press Allow, then paste the code it shows:</li>
        </ol>
        <UFormField label="Code from Dropbox"><UInput v-model="dropboxCode" class="w-full" required autocomplete="off" autocapitalize="none" spellcheck="false" /></UFormField>
        <UButton type="submit" label="Connect" :loading="busy" />
      </form>

      <form v-else class="space-y-4" @submit.prevent="connectS3">
        <UFormField label="Address" hint="The S3 endpoint"><UInput v-model="s3.endpoint" class="w-full" required placeholder="https://s3.example.com" inputmode="url" autocapitalize="none" spellcheck="false" /></UFormField>
        <UFormField label="Bucket"><UInput v-model="s3.bucket" class="w-full" required autocapitalize="none" spellcheck="false" /></UFormField>
        <UFormField label="Key ID"><UInput v-model="s3.keyId" class="w-full" required autocomplete="off" autocapitalize="none" spellcheck="false" /></UFormField>
        <UFormField label="Secret key"><SecretInput v-model="s3.secretKey" class="w-full" required /></UFormField>
        <UFormField label="Region" hint="Optional"><UInput v-model="s3.region" class="w-full" autocapitalize="none" spellcheck="false" /></UFormField>
        <div class="flex flex-wrap items-center gap-3">
          <UButton type="submit" label="Connect" :loading="busy" />
          <a :href="`${OFFSITE_GUIDE}#other-storage`" target="_blank" rel="noopener" class="text-sm text-muted underline">Where to find these</a>
        </div>
      </form>
    </div>

    <template v-else-if="line">
      <div class="flex items-start gap-3">
        <UIcon :name="tones[line.tone].icon" class="mt-0.5 size-5 shrink-0" :class="tones[line.tone].class" />
        <p class="min-w-0" aria-live="polite">{{ line.text }}</p>
      </div>
      <div v-if="offsite.destination && !offsite.inEnv" class="mt-3 flex flex-wrap gap-2">
        <UButton v-if="line.action?.kind === 'signIn'" :label="offsite.destination.provider === 's3' ? 'Enter the keys again' : 'Sign in again'" :loading="busy" @click="choose(offsite.destination.provider)" />
        <UButton v-else-if="line.action?.kind === 'retry'" label="Try now" :loading="busy" @click="sendTest" />
        <UButton v-else-if="line.action?.kind === 'space'" :to="line.action.url" target="_blank" external label="Free up space" trailing-icon="i-lucide-external-link" />
        <UButton v-if="line.tone === 'ok'" label="Send a test file" color="neutral" variant="outline" :loading="busy" @click="sendTest" />
        <UButton label="Disconnect" color="neutral" variant="ghost" @click="disconnect" />
      </div>
      <div v-if="offsite.destination && !offsite.keysNoted" class="mt-4 space-y-3 rounded-xl bg-elevated p-4">
        <p>To restore on another server you also need <b class="wrap-anywhere">ENCRYPTION_KEY</b> and <b class="wrap-anywhere">BACKUP_PASSWORD</b> from this server's .env file. Keep both in a password manager or on paper, not only here or in {{ name }}.</p>
        <UButton label="I have both" color="neutral" variant="outline" :loading="busy" @click="act(() => send('/api/offsite/keys-noted', 'POST'))" />
      </div>
    </template>

    <template v-else>
      <h3 class="font-medium text-highlighted">Keep a copy away from this server</h3>
      <p class="text-sm text-muted">Encrypted before it leaves. Choose where:</p>
      <ul class="mt-1 divide-y divide-default">
        <li v-for="c in choices" :key="c.provider">
          <button v-if="c.ready" type="button" class="flex min-h-12 w-full items-center justify-between gap-4 py-2 text-left" @click="choose(c.provider)">
            <span class="min-w-0"><span class="block">{{ OFFSITE_NAMES[c.provider] }}</span><span class="block text-sm text-muted">{{ c.hint }}</span></span>
            <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
          </button>
          <div v-else class="flex min-h-12 items-center justify-between gap-4 py-2">
            <span class="min-w-0"><span class="block text-muted">{{ OFFSITE_NAMES[c.provider] }}</span><span class="block text-sm text-muted">Not set up on this server</span></span>
            <UButton :to="`${OFFSITE_GUIDE}#${c.provider === 'google' ? 'google-drive' : 'dropbox'}`" target="_blank" external label="How to set it up" trailing-icon="i-lucide-external-link" color="neutral" variant="ghost" class="shrink-0" />
          </div>
        </li>
      </ul>
    </template>
  </div>
</template>
