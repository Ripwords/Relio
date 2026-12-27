<script setup lang="ts">
import { fixes, protection } from '~~/shared/backup'
import { OFFSITE_GUIDE, OFFSITE_NAMES, notSetUp, offsiteLine, size, s3Problems, type OffsiteProvider, type S3Form } from '~~/shared/offsite'

const { data: settings, refresh } = await useFetch('/api/settings', { key: 'settings' })
const { act, busy } = useAct()
const jobs = useJobs()
const confirm = useConfirm()
const active = jobs.active(['backup-run', 'backup-test', 'backup-connect'])
const offsite = computed(() => settings.value?.offsite)
const report = computed(() => offsite.value?.report)
const destination = computed(() => offsite.value?.inEnv ? null : offsite.value?.destination)
const provider = computed(() => offsite.value?.inEnv ? 'env' : destination.value?.provider ?? null)
const name = computed(() => provider.value === 'env' ? 'Server-managed storage' : provider.value ? OFFSITE_NAMES[provider.value] : '')
const now = ref(new Date())
const line = computed(() => offsite.value ? offsiteLine(offsite.value, now.value, settingsTime) : null)
const last = computed(() => {
  const copy = offsite.value?.last
  if (!provider.value || !copy || (destination.value && Date.parse(copy.at) < Date.parse(destination.value.connectedAt))) return null
  return copy
})
const free = computed(() => line.value?.tone === 'ok' ? report.value?.latest?.free : null)
const local = computed(() => {
  const b = settings.value?.backup
  const recorded = report.value?.history.find(r => r.kind === 'local' && r.ok)?.at
  return recorded ?? (b && b.state !== 'none' && b.local ? b.finishedAt : null)
})
const localFailed = computed(() => {
  const b = settings.value?.backup
  return b && b.state !== 'none' && !b.local
})
const status = computed(() => protection({
  local: local.value, copied: last.value?.at ?? null, tested: report.value?.test?.at ?? null,
  connected: Boolean(provider.value), saved: Boolean(report.value?.saved),
  failed: Boolean(localFailed.value), problem: line.value?.tone === 'problem' || destination.value?.test.state === 'waiting',
  testFailed: report.value?.test?.ok === false,
}, now.value.getTime()))
const safe = computed(() => status.value === 'protected')
const summary = computed(() => [safe.value ? 'Protected' : 'Needs attention', name.value,
  last.value ? settingsTime(new Date(last.value.at)) : local.value ? 'Local only' : 'No backup yet',
  last.value?.bytes != null ? size(last.value.bytes) : null,
].filter(Boolean).join(' · '))
const message = computed(() => {
  switch (status.value) {
    case 'connect': return 'Keep a copy away from this server in case you lose it.'
    case 'save': return 'Save your backup password and document key away from this server.'
    case 'local': return fixes[report.value?.history.find(r => r.kind === 'local')?.problem ?? 'local']
    case 'destination': {
      if (line.value?.action?.kind === 'signIn' && provider.value === 'google') return 'Google sign-in expired. Reconnect to resume copies.'
      if (line.value?.action?.kind === 'space') return 'Storage is full. Make room before the next copy.'
      return line.value?.text.split(' Last copy:')[0]
    }
    case 'backup': return last.value ? 'No fresh backup in the last 48 hours. Check the backup service.' : 'Make a backup to send the first off-site copy.'
    case 'read': return 'Check that you can read your latest off-site copy.'
    case 'failed': return fixes[report.value?.test?.problem ?? 'other']
    case 'protected': return ''
  }
})
const next = computed(() => {
  const schedule = report.value?.schedule
  const b = settings.value?.backup
  if (!schedule) return 'Check backup service'
  if (!b || b.state === 'none') return 'At startup'
  if (b.state === 'failed') {
    const retry = new Date(Date.parse(b.finishedAt) + 3600000)
    return retry <= now.value ? 'Retry due' : settingsTime(retry)
  }
  return schedule.at + (schedule.zone === 'Asia/Kuala_Lumpur' ? ' MYT' : ' ' + schedule.zone)
})

const step = ref<OffsiteProvider | null>(null)
const choosing = ref(false)
const saving = ref(false)
const password = useTemplateRef('password')
const google = ref<{ userCode: string, address: string } | null>(null)
const connecting = jobs.active('backup-connect')
watch(() => connecting.value?.stage, async stage => {
  if (stage !== 'code' || import.meta.server) { google.value = null; return }
  await challenge()
}, { immediate: true })
async function challenge() {
  const result = await $fetch('/api/offsite/google-poll', { method: 'POST' }).catch(() => null)
  if (result?.challenge && connecting.value?.stage === 'code') google.value = result.challenge
}
let timer: ReturnType<typeof setTimeout>
onMounted(() => {
  if (location.hash === '#backup') nextTick(() => document.getElementById('backup')?.scrollIntoView())
  const tick = () => {
    if (!google.value && connecting.value?.stage === 'code') void challenge()
    now.value = new Date()
    if (document.visibilityState === 'visible') void refresh()
    timer = setTimeout(tick, line.value?.tone === 'waiting' ? 5000 : 60000)
  }
  timer = setTimeout(tick, 5000)
})
onBeforeUnmount(() => clearTimeout(timer))

const dropboxCode = ref('')
const s3 = reactive<S3Form>({ endpoint: '', bucket: '', keyId: '', secretKey: '', region: '' })
const s3Wrong = ref<ReturnType<typeof s3Problems>>({})
function back() {
  step.value = null
  choosing.value = false
  dropboxCode.value = ''
  s3.secretKey = ''
}
async function connect(provider: OffsiteProvider, body?: Record<string, unknown>) {
  if (destination.value && !await confirm('Replace the current connection?', 'Future copies go to the new connection. Existing backups stay where they are.', 'Replace connection')) return
  if (await act(() => jobs.start('/api/offsite/' + provider, body))) back()
}
const connectDropbox = () => connect('dropbox', { code: dropboxCode.value })
watch(s3, () => {
  const still = s3Problems(s3)
  s3Wrong.value = Object.fromEntries(Object.entries(s3Wrong.value).filter(([field]) => field in still))
})
async function connectS3() {
  s3Wrong.value = s3Problems(s3)
  if (!Object.keys(s3Wrong.value).length) await connect('s3', { ...s3, region: s3.region.trim() || null })
}
function choose(p: OffsiteProvider) {
  if (p === 'google') { void connect('google'); return }
  if (p === 's3' && destination.value?.provider === 's3') s3.bucket = destination.value.detail ?? ''
  step.value = p
}
async function disconnect() {
  if (await confirm('Disconnect ' + name.value + '?', 'Relio forgets the connection. Existing copies stay there. Reconnect to send new copies.', 'Disconnect')) await act(() => send('/api/offsite', 'DELETE'), 'Disconnected')
}
async function run(mode: 'backup' | 'read' | 'check') {
  const [title, detail, action] = {
    backup: ['Back up now?', 'Makes a backup and applies the usual retention rules.', 'Back up'],
    read: ['Test the latest off-site copy?', 'Reads the whole copy without replacing anything. Your provider may charge for downloads.', 'Run test'],
    check: ['Check this connection?', 'Sends and deletes a small test file. A missing or failed copy is retried.', 'Check'],
  }[mode] as [string, string, string]
  if (await confirm(title, detail, action)) await act(() => mode === 'check' ? jobs.start('/api/offsite/test') : jobs.start('/api/offsite/run', { mode }))
}
const all = computed(() => [
  { provider: 'google' as const, hint: 'Sign in with a short code', ready: offsite.value?.providers.google ?? false },
  { provider: 'dropbox' as const, hint: 'Sign in and paste a code', ready: Boolean(offsite.value?.providers.dropboxAddress) },
  { provider: 's3' as const, hint: 'Backblaze B2, Cloudflare R2 or S3', ready: true },
])
const choices = computed(() => all.value.filter(c => c.ready))
const missing = computed(() => notSetUp(all.value.filter(c => !c.ready).map(c => c.provider)))
const needsAccess = computed(() => line.value?.action?.kind === 'signIn')
const reconnect = computed(() => choices.value.some(c => c.provider === provider.value))
function save() {
  if (!password.value) return
  password.value.open = true
  password.value.scrollIntoView({ block: 'nearest' })
}
</script>

<template>
  <SettingsRow v-if="offsite && report" id="backup" title="Backup" :summary="summary" :warning="!safe" @collapse="back">
    <div v-if="step" class="space-y-4">
      <div class="flex items-center justify-between gap-3">
        <h3 class="min-w-0 font-medium text-highlighted">{{ OFFSITE_NAMES[step] }}</h3>
        <UButton label="Back" color="neutral" variant="ghost" @click="back" />
      </div>
      <form v-if="step === 'dropbox'" class="space-y-4" @submit.prevent="connectDropbox">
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
    <div v-else class="space-y-4 text-sm">
      <div v-if="google" class="space-y-2">
        <p>Open <a :href="google.address" target="_blank" rel="noopener" class="text-primary underline">Google</a>, enter this code and press Allow.</p>
        <CopyField :value="google.userCode" label="Code" />
      </div>
      <template v-else>
        <dl v-if="local || last || report.test" class="grid grid-cols-2 gap-3 rounded-xl bg-muted p-3 sm:grid-cols-4">
          <div v-if="local"><dt class="text-muted">Local</dt><dd class="font-medium">{{ settingsTime(new Date(local)) }}</dd></div>
          <div v-if="last"><dt class="text-muted">Off-site</dt><dd class="font-medium">{{ settingsTime(new Date(last.at)) }}</dd></div>
          <div v-if="last || report.test">
            <dt class="text-muted">Restore test</dt>
            <dd v-if="report.test" class="font-medium" :class="report.test.ok ? 'text-success' : 'text-error'">{{ report.test.ok ? 'Passed' : 'Failed' }} · {{ settingsTime(new Date(report.test.at)) }}</dd>
            <dd v-else>Not tested yet</dd>
          </div>
          <div><dt class="text-muted">Next run</dt><dd class="font-medium">{{ next }}</dd></div>
        </dl>
        <p v-if="message && !choosing && !active" class="flex items-start gap-2" aria-live="polite">
          <UIcon name="i-lucide-circle-alert" class="mt-0.5 size-5 shrink-0 text-warning" />
          <span class="min-w-0">{{ message }}</span>
        </p>
        <div v-if="!choosing && provider" class="flex flex-wrap gap-2">
          <UButton v-if="needsAccess && reconnect && destination" label="Reconnect" :disabled="!!active || busy" @click="choose(destination.provider)" />
          <UButton v-if="status === 'save' && !saving" label="Save password" icon="i-lucide-key-round" @click="save" />
          <UButton v-if="line?.guide" :to="line.guide.url" target="_blank" external :label="line.guide.label" />
          <UButton v-if="line?.action?.kind === 'space'" :to="line.action.url" target="_blank" external label="Free up space" />
          <UButton v-if="last" label="Test restore" :color="['read', 'failed'].includes(status) ? 'primary' : 'neutral'" :variant="['read', 'failed'].includes(status) ? 'solid' : 'outline'" :disabled="!!active || busy" @click="run('read')" />
          <UButton label="Back up now" :color="['backup', 'local', 'protected'].includes(status) ? 'primary' : 'neutral'" :variant="['backup', 'local', 'protected'].includes(status) ? 'solid' : 'outline'" :disabled="!!active || busy" @click="run('backup')" />
        </div>
        <div v-if="choosing || !provider" class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <h4 class="font-medium">{{ choosing ? 'Switch destination' : 'Connect storage' }}</h4>
            <UButton v-if="choosing" label="Cancel" color="neutral" variant="ghost" @click="back" />
          </div>
          <UButton v-if="choices.length === 1" label="Connect S3 storage" :disabled="!!active || busy" @click="choose('s3')" />
          <ul v-else class="divide-y divide-default">
            <li v-for="c in choices" :key="c.provider">
              <button type="button" :disabled="!!active || busy" class="flex min-h-12 w-full items-center justify-between gap-4 py-2 text-left" @click="choose(c.provider)">
                <span class="min-w-0"><span class="block font-medium text-primary">{{ OFFSITE_NAMES[c.provider] }}</span><span class="block text-muted">{{ c.hint }}</span></span>
                <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-muted" />
              </button>
            </li>
          </ul>
          <p v-if="missing" class="text-muted">{{ missing.text }} <a :href="OFFSITE_GUIDE + missing.anchor" target="_blank" rel="noopener" class="text-primary underline">{{ missing.link }}</a></p>
          <UButton v-if="!provider" label="Back up locally now" color="neutral" variant="outline" :disabled="!!active || busy" @click="run('backup')" />
        </div>
        <div v-else class="space-y-2 border-t border-default pt-3">
          <p class="font-medium">{{ name }}<span v-if="report.latest?.account" class="font-normal"> · {{ report.latest.account }}</span></p>
          <p v-if="free != null || last?.copies != null" class="text-muted">
            {{ [last?.copies != null ? plural(last.copies, 'copy', 'copies') + ' kept' : null, free != null ? size(free) + ' free' : null].filter(Boolean).join(' · ') }}
          </p>
          <p v-if="offsite.inEnv">Change storage in .env on the server.</p>
          <div v-else-if="destination" class="flex flex-wrap gap-1">
            <UButton label="Check connection" color="neutral" variant="outline" :disabled="!!active || busy" @click="run('check')" />
            <UButton v-if="reconnect && !needsAccess" label="Reconnect" color="neutral" variant="ghost" :disabled="!!active || busy" @click="choose(destination.provider)" />
            <UButton v-if="choices.length > 1 || !reconnect" label="Switch" color="neutral" variant="ghost" :disabled="!!active || busy" @click="choosing = true" />
            <UButton label="Disconnect" color="neutral" variant="ghost" :disabled="!!active || busy" @click="disconnect" />
          </div>
          <details v-if="line?.detail || destination?.detail" class="text-muted">
            <summary class="cursor-pointer">Technical details</summary>
            <p v-if="destination?.detail">Bucket · {{ destination.detail }}</p>
            <p>{{ line?.detail }}</p>
          </details>
        </div>
      </template>
      <details ref="password" @toggle="saving = !!password?.open" class="border-t border-default pt-3">
        <summary class="cursor-pointer font-medium">Backup password <span class="font-normal text-muted">· {{ report.saved ? 'Saved' : 'Keep a copy' }}</span></summary>
        <BackupPassword :saved="report.saved" />
      </details>
      <details class="border-t border-default pt-3">
        <summary class="cursor-pointer font-medium">Restore or move to a new server</summary>
        <BackupRestore :provider="provider" />
      </details>
      <div class="space-y-2 border-t border-default pt-3">
        <h4 class="font-medium">Recent runs</h4>
        <p class="text-muted">Relio keeps the last 10, hourly copies for 48 hours, 14 daily, 8 weekly and 12 monthly, then removes older copies{{ offsite.inEnv ? ' locally only' : '' }}.</p>
        <BackupHistory :history="report.history" />
      </div>
    </div>
  </SettingsRow>
</template>
