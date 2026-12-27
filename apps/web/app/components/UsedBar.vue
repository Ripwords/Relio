<script setup lang="ts">
/** How much of a limit is used, out of 100. The words beside it say the amounts. */
const { share } = defineProps<{ share: number }>()
</script>

<template>
  <svg class="block h-2 w-full" viewBox="0 0 100 2" preserveAspectRatio="none" aria-hidden="true">
    <rect width="100" height="2" rx="0.6" class="fill-(--ui-bg-accented)" />
    <rect v-if="share > 0" :width="Math.max(1.5, Math.min(100, share))" height="2" rx="0.6" class="fill-(--ui-primary)" />
  </svg>
</template>
