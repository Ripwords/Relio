<script setup lang="ts">
import type { NuxtError } from '#app'

const { error } = defineProps<{ error: NuxtError }>()
const missing = computed(() => error.statusCode === 404)
const title = computed(() => missing.value ? 'This page doesn’t exist' : 'Something went wrong')
useHead({ title })
</script>

<template>
  <UApp>
    <main class="mx-auto flex min-h-dvh max-w-sm flex-col items-start justify-center gap-4 px-4 py-10">
      <h1 class="text-xl font-semibold text-highlighted">{{ title }}</h1>
      <p class="text-muted">{{ missing ? 'The address may be wrong, or the page may have moved.' : 'Your records are not affected. Try again in a moment.' }}</p>
      <UButton v-if="missing" label="Go to Home" @click="clearError({ redirect: '/' })" />
      <UButton v-else label="Try again" @click="reloadNuxtApp({ force: true })" />
    </main>
  </UApp>
</template>
