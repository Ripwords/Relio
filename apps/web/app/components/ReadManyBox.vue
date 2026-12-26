<script setup lang="ts">
/** The one button that reads several documents, and how far it has got. Nothing is sent to the AI service until it is pressed. */
const { label, note, progress, stopping, solid = true } = defineProps<{
  label: string
  /** What pressing it sends, and where. */
  note: string
  progress: { at: number, of: number } | undefined
  stopping: boolean
  /** Whether this is the one main thing to do on the page. */
  solid?: boolean
}>()
const emit = defineEmits<{ read: [], stop: [] }>()
</script>

<template>
  <div class="rounded-lg bg-elevated p-4">
    <div v-if="progress" class="flex items-center justify-between gap-3">
      <p role="status" class="min-w-0 text-highlighted">{{ stopping ? `Stopping after ${progress.at} of ${progress.of}` : `Reading ${progress.at} of ${progress.of}` }}</p>
      <UButton label="Stop" color="neutral" variant="outline" class="shrink-0" :disabled="stopping" @click="emit('stop')" />
    </div>
    <div v-else class="flex flex-col items-start gap-2">
      <UButton :label="label" icon="i-lucide-scan-text" :color="solid ? 'primary' : 'neutral'" :variant="solid ? 'solid' : 'outline'" @click="emit('read')" />
      <p class="text-sm text-muted">{{ note }}</p>
    </div>
  </div>
</template>
