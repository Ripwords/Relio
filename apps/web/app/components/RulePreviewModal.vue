<script setup lang="ts">
import type { RulePreview } from '~~/shared/rules'

defineProps<{ title: string, action: string, preview: RulePreview, year: number }>()
const emit = defineEmits<{ close: [boolean] }>()
</script>

<template>
  <UModal :title="title" :close="false" :ui="{ title: 'wrap-anywhere' }" @update:open="(open: boolean) => { if (!open) emit('close', false) }">
    <template #body>
      <div class="space-y-5">
        <ul v-if="preview.lines.length" class="space-y-2"><li v-for="line in preview.lines" :key="line" class="wrap-anywhere">{{ keepAmounts(line) }}</li></ul>
        <div class="rounded-xl bg-elevated p-4"><RuleEffect :preview="preview" :year="year" /></div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="ghost" @click="emit('close', false)" />
        <UButton :label="action" @click="emit('close', true)" />
      </div>
    </template>
  </UModal>
</template>
