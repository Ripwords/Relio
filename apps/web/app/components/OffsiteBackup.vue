<script setup lang="ts">
import type { JobView } from '~~/shared/jobs'
import { OFFSITE_GUIDE, OFFSITE_NAMES, notSetUp, offsiteKept, offsiteLine, s3Problems, type OffsiteProvider, type S3Form } from '../../shared/offsite'

/**
 * Who: the person who looks after the household's records. Job: keep a copy of the backup somewhere
 * other than this server. Steps: choose where, sign in or paste keys, and Relio sends a test file.
 */
const { data: settings, refresh } = await useFetch('/api/settings', { key: 'settings' })
const { act, busy } = useAct()
const jobs = useJobs()
const confirm = useConfirm()
const toast = useToast()
const offsite = computed(() => settings.value?.offsite)

/** The step in view while connecting. Null shows the choices, or the line once connected. */
const step = ref<OffsiteProvider | null>(null)
const now = ref(new Date())
const line = computed(() => offsite.value ? offsiteLine(offsite.value, now.value, settingsTime) : null)
const kept = computed(() => offsite.value ? offsiteKept(offsite.value) : null)
const name = computed(() => {
  const d = offsite.value?.destination
  return d ? d.provider === 's3' ? d.detail ?? 'your storage' : OFFSITE_NAMES[d.provider] : ''
})

const local = computed(() => settings.value ? backupSummary(settings.value.backup, null) : '')
const summary = computed(() => {
  const site = offsite.value
  if (!site || !settings.value) return local.value
  const destination = site.inEnv ? 'Off-site' : site.destination ? OFFSITE_NAMES[site.destination.provider] : ''
  const copy = line.value?.tone === 'problem' ? `${destination} · Copy needs attention`
    : line.value?.tone === 'waiting' ? `${destination} · Copy pending`
    : line.value && site.last ? `${destination} · ${settingsTime(new Date(site.last.at))}` : null
  return backupSummary(settings.value.backup, copy)
})
const warning = computed(() => line.value?.tone === 'problem' || ['late', 'failed'].includes(settings.value?.backup.state ?? ''))

// While a test file or the first copy is on its way, the line follows it.
let watching: ReturnType<typeof setInterval> | undefined
watch(() => line.value?.tone === 'waiting' && !offsite.value?.inEnv, (waiting) => {
  clearInterval(watching)
  if (waiting && import.meta.client) watching = setInterval(() => { now.value = new Date(); void refresh() }, 3000)
}, { immediate: true })

const google = ref<{ userCode: string, address: string } | null>(null)
const googleEnded = ref<'denied' | 'expired' | null>(null)
/** Why no code could be shown. It stays on screen: it can name a setting to fix. */
const googleProblem = ref('')
const starting = ref(false)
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
  if (starting.value) return
  stopGoogle()
  googleEnded.value = null
  googleProblem.value = ''
  step.value = 'google'
  starting.value = true
  try {
    const shown = await $fetch('/api/offsite/google', { method: 'POST' })
    google.value = shown
    asking = setTimeout(askGoogle, shown.interval * 1000)
  }
  catch (error) { googleProblem.value = problemOf(error) }
  finally { starting.value = false }
}

const dropboxCode = ref('')
const s3 = reactive<S3Form>({ endpoint: '', bucket: '', keyId: '', secretKey: '', region: '' })
const s3Wrong = ref<ReturnType<typeof s3Problems>>({})
async function connect(run: () => Promise<unknown>): Promise<void> {
  if (!await act(run)) return
  step.value = null
  dropboxCode.value = ''
  s3.secretKey = ''
}
const connectDropbox = (): Promise<void> => connect(() => send('/api/offsite/dropbox', 'POST', { code: dropboxCode.value }))
// A message goes as soon as its field is put right.
watch(s3, () => {
  const still = s3Problems(s3)
  s3Wrong.value = Object.fromEntries(Object.entries(s3Wrong.value).filter(([field]) => field in still))
})
async function connectS3(): Promise<void> {
  s3Wrong.value = s3Problems(s3)
  if (Object.keys(s3Wrong.value).length) return
  await connect(() => send('/api/offsite/s3', 'POST', { ...s3, region: s3.region.trim() || null }))
}

function choose(provider: OffsiteProvider): void {
  if (provider === 'google') { void startGoogle(); return }
  // Entering the keys again starts from the bucket already in use.
  const d = offsite.value?.destination
  if (provider === 's3' && !s3.bucket && d?.provider === 's3') s3.bucket = d.detail ?? ''
  step.value = provider
}
function back(): void {
  stopGoogle()
  step.value = null
}
/** Set by "Send a test file", so that a good answer is said once. A failed one has its own line. */
const testAsked = ref(false)
async function sendTest(checking = false): Promise<void> {
  if (await act(async () => { jobs.quiet(await send<JobView>('/api/offsite/test', 'POST')) })) testAsked.value = checking
}
watch(() => offsite.value?.destination?.test.state, (state, before) => {
  if (before !== 'waiting' || !testAsked.value) return
  testAsked.value = false
  if (state === 'ok') toast.add({ title: 'The test file arrived', color: 'success', icon: 'i-lucide-check', duration: 2500 })
})
async function disconnect(): Promise<void> {
  if (await confirm(`Disconnect ${name.value}?`, `Relio stops sending copies there. The copies already in ${name.value} stay until you delete them yourself.`, 'Disconnect')) await act(() => send('/api/offsite', 'DELETE'), 'Disconnected')
}
onBeforeUnmount(() => { clearInterval(watching); clearTimeout(asking) })

const all = computed(() => [
  { provider: 'google' as const, hint: 'Sign in with a short code', ready: offsite.value?.providers.google ?? false },
  { provider: 'dropbox' as const, hint: 'Sign in and paste a code', ready: Boolean(offsite.value?.providers.dropboxAddress) },
  { provider: 's3' as const, hint: 'Backblaze B2, Cloudflare R2 or any S3 storage', ready: true },
])
const choices = computed(() => all.value.filter(c => c.ready))
const missing = computed(() => notSetUp(all.value.filter(c => !c.ready).map(c => c.provider)))
const tones = { ok: { icon: 'i-lucide-cloud-check', class: 'text-success' }, waiting: { icon: 'i-lucide-loader-circle', class: 'animate-spin text-muted' }, problem: { icon: 'i-lucide-circle-alert', class: 'text-error' } } as const
</script>

<template>
  <SettingsRow v-if="offsite" id="backup" title="Backup" :summary="summary" :warning="warning">
    <p v-if="summary !== local" class="mb-3 text-sm text-muted">On this server · {{ local }}</p>
    <div v-if="step" class="space-y-4">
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
          <UButton label="Get a new code" :loading="starting" @click="startGoogle" />
        </div>
        <p v-else-if="starting" class="text-muted">Asking Google for a code…</p>
        <div v-else class="space-y-3">
          <p v-if="googleProblem" class="text-error" role="alert">{{ googleProblem }}</p>
          <UButton label="Get a code" @click="startGoogle" />
        </div>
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

      <form v-else class="space-y-4" novalidate @submit.prevent="connectS3">
        <UFormField label="Address" hint="The S3 endpoint" :error="s3Wrong.endpoint"><UInput v-model="s3.endpoint" class="w-full" required placeholder="https://s3.example.com" inputmode="url" autocapitalize="none" spellcheck="false" /></UFormField>
        <UFormField label="Bucket" :error="s3Wrong.bucket"><UInput v-model="s3.bucket" class="w-full" required autocapitalize="none" spellcheck="false" /></UFormField>
        <UFormField label="Key ID" :error="s3Wrong.keyId"><UInput v-model="s3.keyId" class="w-full" required autocomplete="off" autocapitalize="none" spellcheck="false" /></UFormField>
        <UFormField label="Secret key" :error="s3Wrong.secretKey"><SecretInput v-model="s3.secretKey" class="w-full" required /></UFormField>
        <UFormField label="Region" hint="Optional" :error="s3Wrong.region"><UInput v-model="s3.region" class="w-full" autocapitalize="none" spellcheck="false" /></UFormField>
        <div class="flex flex-wrap items-center gap-3">
          <UButton type="submit" label="Connect" :loading="busy" />
          <a :href="`${OFFSITE_GUIDE}#other-storage`" target="_blank" rel="noopener" class="text-sm text-muted underline">Where to find these</a>
        </div>
      </form>
    </div>

    <template v-else-if="line">
      <!-- A problem is said openly: folded away, the warning on the row led nowhere. -->
      <details v-if="offsite.inEnv && line.tone !== 'problem'" class="text-sm text-muted">
        <summary class="cursor-pointer">Technical details</summary>
        {{ line.text }}
      </details>
      <div v-else class="flex items-start gap-3">
        <UIcon :name="tones[line.tone].icon" class="mt-0.5 size-5 shrink-0" :class="tones[line.tone].class" />
        <p class="min-w-0" aria-live="polite">{{ line.text }}</p>
      </div>
      <p v-if="kept" class="mt-2 text-sm text-muted">{{ kept }}</p>
      <!-- What the provider said about a failure Relio has no sentence for, so that it can be looked up. -->
      <details v-if="line.detail" class="mt-3 text-sm text-muted">
        <summary class="cursor-pointer">Technical details</summary>
        <p class="mt-1 wrap-anywhere">{{ line.detail }}</p>
      </details>
      <div v-if="line.guide || (offsite.destination && !offsite.inEnv)" class="mt-3 flex flex-wrap gap-2">
        <!-- The fix is made elsewhere, so the way there comes first and trying again second. -->
        <UButton v-if="line.guide" :to="line.guide.url" target="_blank" external :label="line.guide.label" trailing-icon="i-lucide-external-link" />
        <template v-if="offsite.destination && !offsite.inEnv">
          <UButton v-if="line.action?.kind === 'signIn'" variant="outline" :label="offsite.destination.provider === 's3' ? 'Enter the keys again' : 'Sign in again'" :loading="busy" @click="choose(offsite.destination.provider)" />
          <UButton v-else-if="line.action?.kind === 'retry'" variant="outline" label="Try now" :loading="busy" @click="sendTest()" />
          <UButton v-else-if="line.action?.kind === 'space'" variant="outline" :to="line.action.url" target="_blank" external label="Free up space" trailing-icon="i-lucide-external-link" />
          <UButton v-if="line.tone === 'ok'" label="Send a test file" color="neutral" variant="outline" :loading="busy" @click="sendTest(true)" />
          <UButton label="Disconnect" color="neutral" variant="ghost" @click="disconnect" />
        </template>
      </div>
      <div v-if="offsite.destination && !offsite.keysNoted" class="mt-4 space-y-3 border-t border-default pt-3 text-sm">
        <p>Save both restore keys in a password manager or on paper.</p>
        <details>
          <summary class="cursor-pointer">Technical details</summary>
          Keep <b>ENCRYPTION_KEY</b> and <b>BACKUP_PASSWORD</b> from this server’s .env file.
        </details>
        <UButton label="I have both" color="neutral" variant="outline" :loading="busy" @click="act(() => send('/api/offsite/keys-noted', 'POST'))" />
      </div>
    </template>

    <template v-else>
      <h3 class="font-medium text-highlighted">Keep an off-site copy</h3>
      <p class="text-sm text-muted">Encrypted before it leaves this server.</p>
      <ul class="mt-1 divide-y divide-default">
        <li v-for="c in choices" :key="c.provider">
          <button type="button" class="flex min-h-12 w-full items-center justify-between gap-4 py-2 text-left" @click="choose(c.provider)">
            <span class="min-w-0"><span class="block">{{ OFFSITE_NAMES[c.provider] }}</span><span class="block text-sm text-muted">{{ c.hint }}</span></span>
            <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
          </button>
        </li>
      </ul>
      <p v-if="missing" class="mt-2 text-sm text-muted">
        {{ missing.text }} <ULink :to="`${OFFSITE_GUIDE}${missing.anchor}`" target="_blank" class="text-primary underline">{{ missing.link }}</ULink>
      </p>
    </template>
  </SettingsRow>
</template>
