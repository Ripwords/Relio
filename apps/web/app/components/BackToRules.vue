<script setup lang="ts">
defineProps<{ year: number }>()
</script>

<template>
  <UButton :label="`Tax rules ${year}`" icon="i-lucide-arrow-left" color="neutral" variant="link" class="mb-2 px-0" :to="{ path: '/rules', query: { year } }" />
</template>
