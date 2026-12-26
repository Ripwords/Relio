<script setup lang="ts">
import type { ChatSummary } from '~~/shared/chat'

const { chats, current } = defineProps<{ chats: ChatSummary[], current: string }>()
const emit = defineEmits<{ remove: [id: string] }>()
const open = defineModel<boolean>('open', { required: true })
const confirm = useConfirm()
async function remove(id: string): Promise<void> {
  if (await confirm('Delete this chat?', 'Its records and documents stay.', 'Delete')) emit('remove', id)
}
</script>

<template>
  <USlideover v-model:open="open" title="Past chats">
    <template #body>
      <ul class="divide-y divide-default">
        <li v-for="chat in chats" :key="chat.id" class="flex items-center gap-2">
          <NuxtLink :to="{ path: '/chat', query: { id: chat.id } }" class="min-h-14 min-w-0 grow py-2" :aria-current="chat.id === current ? 'page' : undefined" @click="open = false">
            <span class="block truncate text-highlighted" :class="{ 'font-medium': chat.id === current }">{{ chat.title }}</span>
            <span class="block text-sm text-muted">{{ chatDay(chat.updatedAt) }}</span>
          </NuxtLink>
          <UButton icon="i-lucide-trash-2" color="neutral" variant="ghost" :aria-label="`Delete ${chat.title}`" @click="remove(chat.id)" />
        </li>
      </ul>
    </template>
  </USlideover>
</template>
