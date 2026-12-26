<script setup lang="ts">
definePageMeta({ layout: 'bare' })
useHead({ title: 'Sign in · Relio' })
const route = useRoute()
const password = ref('')
const problem = ref('')
const busy = ref(false)

async function signIn(): Promise<void> {
  busy.value = true
  problem.value = ''
  try {
    await send('/api/login', 'POST', { password: password.value })
    // A full load, so nothing from before sign-in stays on screen.
    window.location.assign(safeRedirect(route.query.redirect, window.location.origin))
  }
  catch (error) {
    problem.value = problemOf(error)
    busy.value = false
  }
}
</script>

<template>
  <form class="space-y-5" @submit.prevent="signIn">
    <h1 class="text-2xl font-semibold text-highlighted">Relio</h1>
    <UAlert v-if="route.query.shared" color="neutral" variant="subtle" icon="i-lucide-circle-alert" title="Nothing was saved" description="You were signed out. Sign in, then share it again." />
    <UFormField label="Password" :error="problem || undefined">
      <UInput v-model="password" type="password" autocomplete="current-password" size="lg" class="w-full" autofocus required />
    </UFormField>
    <UButton type="submit" label="Sign in" size="lg" block :loading="busy" />
  </form>
</template>
