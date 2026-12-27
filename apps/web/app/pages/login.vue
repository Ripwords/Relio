<script setup lang="ts">
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser'

definePageMeta({ layout: 'bare' })
useHead({ title: 'Sign in · Relio' })
const route = useRoute()
const password = ref('')
const problem = ref('')
const busy = ref(false)

const PROBLEMS: Record<string, string> = {
  'not-allowed': 'This Google account is not allowed here.',
  'cancelled': 'Google sign-in was cancelled. Try again, or use the password.',
  'expired': 'That took too long. Try again.',
  'failed': 'Google sign-in did not work. Try again, or use the password.',
  'blocked': 'Too many attempts. Try again in 15 minutes.',
  'google-off': 'Sign in with Google is not set up here. Use the password.',
}
/** What went wrong with a way in other than the password. */
const notice = ref(typeof route.query.problem === 'string' ? PROBLEMS[route.query.problem] ?? '' : '')

const { data: ways } = await useFetch('/api/auth/ways', { key: 'ways-in' })
const back = computed(() => typeof route.query.redirect === 'string' ? route.query.redirect : '')
const google = computed(() => ways.value?.google ? `${ways.value.google}${back.value ? `?redirect=${encodeURIComponent(back.value)}` : ''}` : null)
/** A passkey belongs to one address, so it is offered only when the app is open at that address. */
const passkey = ref(false)
onMounted(() => { passkey.value = ways.value?.passkeys === window.location.origin && browserSupportsWebAuthn() })
const asking = ref(false)

// A full load, so nothing from before sign-in stays on screen.
const enter = (): void => window.location.assign(safeRedirect(route.query.redirect, window.location.origin))

async function signIn(): Promise<void> {
  busy.value = true
  problem.value = ''
  notice.value = ''
  try {
    await send('/api/login', 'POST', { password: password.value })
    enter()
  }
  catch (error) {
    problem.value = problemOf(error)
    busy.value = false
  }
}

async function usePasskey(): Promise<void> {
  asking.value = true
  problem.value = ''
  notice.value = ''
  try {
    const optionsJSON = await $fetch('/api/auth/passkey/options', { method: 'POST' })
    const response = await startAuthentication({ optionsJSON })
    await send('/api/auth/passkey/verify', 'POST', { ...response })
    enter()
  }
  catch (error) {
    // Closing the browser's own prompt is a choice, not a problem.
    if (!(error instanceof Error && ['NotAllowedError', 'AbortError'].includes(error.name))) notice.value = isFetchProblem(error) ? problemOf(error) : 'That passkey did not work. Try again, or use the password.'
    asking.value = false
  }
}
</script>

<template>
  <div class="space-y-5">
    <form class="space-y-5" @submit.prevent="signIn">
      <h1 class="text-2xl font-semibold text-highlighted">Sign in to Relio</h1>
      <UAlert v-if="route.query.shared" color="neutral" variant="subtle" icon="i-lucide-circle-alert" title="Nothing was saved" description="You were signed out. Sign in, then share it again." />
      <UAlert v-if="notice" color="error" variant="subtle" icon="i-lucide-circle-alert" :title="notice" />
      <UFormField label="Password" :error="problem || undefined">
        <UInput v-model="password" type="password" autocomplete="current-password" size="lg" class="w-full" autofocus required />
      </UFormField>
      <UButton type="submit" label="Sign in" size="lg" block :loading="busy" />
    </form>
    <div v-if="google || passkey" class="space-y-3 border-t border-default pt-5">
      <UButton v-if="google" :to="google" external label="Sign in with Google" size="lg" color="neutral" variant="outline" block>
        <template #leading><GoogleMark class="size-5 shrink-0" /></template>
      </UButton>
      <UButton v-if="passkey" label="Sign in with a passkey" icon="i-lucide-key-round" size="lg" color="neutral" variant="outline" block :loading="asking" @click="usePasskey" />
    </div>
  </div>
</template>
