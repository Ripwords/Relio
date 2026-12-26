<script setup lang="ts">
const { busy, stopping, service } = defineProps<{ busy: boolean, stopping: boolean, service: string }>()
const emit = defineEmits<{ send: [], stop: [] }>()
const text = defineModel<string>('text', { required: true })
const files = defineModel<File[]>('files', { required: true })

const leftOut = ref<string | null>(null)
function attach(all: File[] | undefined): void {
  const { files: kept, problem } = addFiles(all ?? [])
  files.value = kept
  leftOut.value = problem
}
const problem = computed(() => overLimit(text.value) ?? leftOut.value)
const ready = computed(() => !overLimit(text.value) && (!!text.value.trim() || !!files.value.length))
function submit(): void {
  if (busy || !ready.value) return
  leftOut.value = null
  emit('send')
}

const box = useTemplateRef('box')
async function focus(): Promise<void> {
  await nextTick()
  box.value?.textareaRef?.focus()
}
defineExpose({ focus })
</script>

<template>
  <div class="space-y-2">
    <UChatPrompt
      ref="box" v-model="text" :files="files" accept="image/jpeg,image/png,image/heic,image/heif,application/pdf,.heic,.heif" :status="busy ? 'streaming' : 'ready'"
      placeholder="Say what you earned or paid" aria-label="Message" :maxrows="8" :autofocus="false" class="rounded-[14px] bg-default p-2" :ui="{ body: 'px-1' }"
      @update:files="attach" @submit="submit"
    >
      <template #files="{ files: chosen, remove }">
        <ul class="flex min-w-0 flex-wrap gap-2" aria-label="Files to send">
          <li v-for="(file, i) in chosen" :key="`${file.name}${file.lastModified}${i}`" class="flex max-w-full items-center gap-1 rounded-[10px] bg-elevated p-1 ps-3 text-sm">
            <span class="min-w-0 truncate">{{ file.name }}</span>
            <UButton icon="i-lucide-x" color="neutral" variant="ghost" :aria-label="`Remove ${file.name}`" :disabled="busy" @click="remove(i)" />
          </li>
        </ul>
      </template>
      <template #footer="{ open }">
        <UButton icon="i-lucide-paperclip" color="neutral" variant="ghost" aria-label="Attach photos or PDFs" @click="open()" />
        <UButton v-if="busy" key="stop" icon="i-lucide-square" color="neutral" variant="soft" aria-label="Stop" :disabled="stopping" @click="emit('stop')" />
        <UButton v-else key="send" type="submit" icon="i-lucide-arrow-up" aria-label="Send" :disabled="!ready" />
      </template>
    </UChatPrompt>
    <p v-if="problem" class="text-sm text-error" role="alert">{{ problem }}</p>
    <p class="text-sm text-muted">What you type and attach, and the records it checks, go to {{ service }}, chosen in Settings. Files are kept in Records.</p>
  </div>
</template>
