<script setup lang="ts">
const { reading } = useRuleReading()
</script>

<template>
  <div v-if="reading !== null" class="flex items-start gap-3 rounded-xl bg-elevated p-4" role="status">
    <UIcon name="i-lucide-loader-circle" class="mt-0.5 size-5 shrink-0 animate-spin text-muted" />
    <div class="min-w-0">
      <p class="text-highlighted wrap-anywhere">Reading {{ reading }}</p>
      <p class="text-sm text-muted">This can take a few minutes. You can use other pages. What it finds will wait for you in Tax rules.</p>
    </div>
  </div>
</template>
