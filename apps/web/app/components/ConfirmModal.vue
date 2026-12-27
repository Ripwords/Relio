<script setup lang="ts">
defineProps<{ title: string, body: string, action: string }>()
const emit = defineEmits<{ close: [boolean] }>()
</script>

<template>
  <UModal :title="title" :description="body" :close="false" @update:open="(open: boolean) => { if (!open) emit('close', false) }">
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="ghost" @click="emit('close', false)" />
        <UButton :label="action" color="error" variant="outline" @click="emit('close', true)" />
      </div>
    </template>
  </UModal>
</template>
