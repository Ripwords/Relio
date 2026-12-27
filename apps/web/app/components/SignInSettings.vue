<script setup lang="ts">
import { WebAuthnError, browserSupportsWebAuthn, startRegistration } from '@simplewebauthn/browser'

const { data: status } = await useFetch('/api/sign-in', { key: 'sign-in' })
const { data: passkeys } = await useFetch('/api/passkeys', { key: 'passkeys' })
const { act, busy } = useAct()
const confirm = useConfirm()
const toast = useToast()

const signedIn = computed(() => {
  const s = status.value?.signedIn
  if (!s || s.how === 'password') return 'You signed in with the password.'
  return s.how === 'google' ? `You signed in with Google as ${s.who}.` : `You signed in with the passkey ${s.who}.`
})
const google = computed(() => status.value?.google)
const GOOGLE_STATE = { on: 'On', off: 'Off', problem: 'Not working' } as const

/** A passkey belongs to one address, so adding one is offered only when the app is open at that address. */
const here = ref<string | null>(null)
const supported = ref(true)
onMounted(() => {
  here.value = window.location.origin
  supported.value = browserSupportsWebAuthn()
})
const address = computed(() => status.value?.passkeys.address ?? null)
const canAdd = computed(() => address.value !== null && address.value === here.value && supported.value)
const cannotAdd = computed(() => passkeyHint({ address: address.value, problem: status.value?.passkeys.problem ?? null, here: here.value, supported: supported.value }))
/** With nothing else set up there is no list to show, only where to start. */
const onlyPassword = computed(() => !status.value || passwordOnly({ google: status.value.google.state, address: address.value, problem: status.value.passkeys.problem, passkeys: passkeys.value?.length ?? 0 }))

const summary = computed(() => {
  if (onlyPassword.value) return 'Password only'
  const methods = ['Password']
  if (google.value?.state === 'on') methods.push('Google')
  if (passkeys.value?.length) methods.push(plural(passkeys.value.length, 'passkey'))
  if (google.value?.state === 'problem') methods.push('Check Google')
  if (status.value?.passkeys.problem) methods.push('Check passkeys')
  return methods.join(' · ')
})

const naming = ref<string | null>(null)
async function add(): Promise<void> {
  const name = naming.value
  if (name === null) return
  const added = await act(async () => {
    const optionsJSON = await $fetch('/api/passkeys/options', { method: 'POST' })
    const response = await startRegistration({ optionsJSON }).catch((error: unknown) => {
      if (error instanceof WebAuthnError && error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') throw new Error('This device already has a passkey here.')
      // Closing the browser's own prompt is a choice, not a problem.
      if (error instanceof Error && ['NotAllowedError', 'AbortError'].includes(error.name)) return null
      throw new Error('That passkey could not be added. Try again.')
    })
    if (!response) throw new Cancelled()
    await send('/api/passkeys', 'POST', { name, response })
  }, 'Passkey added', error => error instanceof Cancelled ? null : error instanceof Error && !isFetchProblem(error) ? error.message : undefined)
  if (added) naming.value = null
}
class Cancelled extends Error {}

async function remove(passkey: { id: string, name: string, current: boolean }): Promise<void> {
  if (passkey.current) {
    if (!await confirm(`Remove ${passkey.name}?`, 'You signed in with this passkey, so you will be signed out.', 'Remove')) return
    // Not through act(): it reloads what is on screen, and this session has just ended.
    try {
      await send(`/api/passkeys/${passkey.id}`, 'DELETE')
      window.location.assign('/login')
    }
    catch (error) { toast.add({ title: problemOf(error), color: 'error', icon: 'i-lucide-circle-alert' }) }
    return
  }
  if (!await act(() => send(`/api/passkeys/${passkey.id}`, 'DELETE'))) return
  const id = `passkey-${passkey.id}`
  toast.add({ id, title: `Removed ${passkey.name}`, color: 'success', icon: 'i-lucide-check', duration: 10_000, actions: [{
    label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const,
    onClick: () => { toast.remove(id); void act(() => send(`/api/passkeys/${passkey.id}/restore`, 'POST'), 'Put back') },
  }] })
}
</script>

<template>
  <SettingsRow id="sign-in" title="Sign-in" :summary="summary" :warning="google?.state === 'problem' || !!status?.passkeys.problem">
    <p v-if="onlyPassword" class="mt-1 text-sm text-muted">
      Google and passkeys need HTTPS.
      <ULink :to="GUIDES.google" target="_blank" class="text-primary underline">Set up Google sign-in</ULink> or
      <ULink :to="GUIDES.passkeys" target="_blank" class="text-primary underline">passkeys</ULink>
    </p>
    <template v-else>
      <p class="mt-1 text-sm text-muted wrap-anywhere">{{ signedIn }}</p>
      <ul class="mt-2 divide-y divide-default">
        <li class="flex items-center justify-between gap-4 py-3">
          <span class="min-w-0">Password</span><span class="shrink-0 text-sm text-muted">On</span>
        </li>
        <li v-if="google" class="py-3">
          <div class="flex items-center justify-between gap-4">
            <span class="min-w-0">Google</span><span class="shrink-0 text-sm" :class="google.state === 'problem' ? 'text-error' : 'text-muted'">{{ GOOGLE_STATE[google.state] }}</span>
          </div>
          <details v-if="google.problem" class="mt-1 text-sm text-muted">
            <summary class="cursor-pointer">Technical details</summary>
            {{ google.problem }}
          </details>
          <template v-if="google.allowed.length">
            <p class="mt-2 text-sm text-muted">Allowed addresses</p>
            <ul><li v-for="email in google.allowed" :key="email" class="wrap-anywhere">{{ email }}</li></ul>
          </template>
          <ULink :to="GUIDES.google" target="_blank" class="mt-2 inline-block text-sm text-primary underline">{{ google.state === 'on' ? 'How to change this' : 'How to set it up' }}</ULink>
        </li>
      </ul>

      <h3 class="mt-4 text-sm font-medium text-muted">Passkeys</h3>
      <ul v-if="passkeys?.length" class="divide-y divide-default">
        <li v-for="p in passkeys" :key="p.id" class="flex items-center justify-between gap-3 py-3">
          <div class="min-w-0">
            <p class="wrap-anywhere">{{ p.name }}</p>
            <p class="text-sm text-muted">Added {{ day(p.addedOn) }}, {{ p.lastUsedOn ? `last used ${day(p.lastUsedOn)}` : 'not used yet' }}{{ p.current ? ', signed in now' : '' }}</p>
          </div>
          <UButton label="Remove" color="neutral" variant="ghost" class="shrink-0" :aria-label="`Remove ${p.name}`" @click="remove(p)" />
        </li>
      </ul>
      <div v-if="cannotAdd" class="mt-2 text-sm text-muted wrap-anywhere">
        <details v-if="status?.passkeys.problem || !address">
          <summary class="cursor-pointer">Technical details</summary>
          {{ cannotAdd }}
        </details>
        <span v-else>{{ cannotAdd }} </span>
        <ULink :to="GUIDES.passkeys" target="_blank" class="text-primary underline">What passkeys need</ULink>
      </div>
      <UButton v-else-if="canAdd" label="Add a passkey" icon="i-lucide-key-round" color="neutral" variant="outline" class="mt-3" @click="naming = ''" />
    </template>

    <UModal :open="naming !== null" title="Add a passkey" description="Sign in on this device with its fingerprint, face or PIN." @update:open="(o: boolean) => { if (!o) naming = null }">
      <template #body>
        <form v-if="naming !== null" class="space-y-4" @submit.prevent="add">
          <UFormField label="Device name"><UInput v-model="naming" class="w-full" placeholder="Laptop" required maxlength="120" autofocus /></UFormField>
          <UButton type="submit" label="Add a passkey" block :loading="busy" />
        </form>
      </template>
    </UModal>
  </SettingsRow>
</template>
