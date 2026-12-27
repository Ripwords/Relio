<script setup lang="ts">
import { onlyMailLinks } from '~~/shared/mail-link'

const { busy, stopping, service } = defineProps<{ busy: boolean, stopping: boolean, /** Named before the first message, and not again. */ service: string | null }>()
const emit = defineEmits<{ send: [], stop: [], /** Links to emails, to fetch from the person's mailbox. They are not sent as a message. */ fetch: [links: string] }>()
const text = defineModel<string>('text', { required: true })
const files = defineModel<File[]>('files', { required: true })

const leftOut = ref<string | null>(null)
function attach(all: File[] | undefined): void {
  const { files: kept, problem } = addFiles(all ?? [])
  files.value = kept
  leftOut.value = problem
}
/** The box takes only the files it accepts, and does not say what it dropped. */
const refused = ref<string | null>(null)
const check = (list: FileList | undefined): void => { refused.value = unreadable([...list ?? []]) }
/** Files dropped anywhere else on the page join the message, as if dropped on the box. */
const prompt = useTemplateRef('prompt')
const dragging = useFileDrop((dropped) => {
  refused.value = unreadable(dropped)
  attach([...files.value, ...dropped.filter(readable)])
}, () => (prompt.value?.$el as HTMLElement | undefined) ?? null)
/** A drop can be both over the limit and hold a file that cannot be read: each is said. */
const problem = computed(() => overLimit(text.value) ?? ([refused.value, leftOut.value].filter(Boolean).join(' ') || null))
const ready = computed(() => !overLimit(text.value) && (!!text.value.trim() || !!files.value.length))
/** Only links to emails, and no file: the emails are fetched from the mailbox, and nothing goes to the AI service. */
const mailLinks = computed(() => !files.value.length && onlyMailLinks(text.value))
function submit(): void {
  if (busy || !ready.value) return
  leftOut.value = refused.value = null
  if (!mailLinks.value) return emit('send')
  emit('fetch', text.value.trim())
  text.value = ''
}

const paperclip = useTemplateRef('paperclip')
/** Opens the file picker. A browser allows that only during a press, so nothing may come before it. */
const pick = (): void => { (paperclip.value?.$el as HTMLElement | undefined)?.click() }
defineExpose({ pick })
</script>

<template>
  <div class="space-y-2" @drop.capture="check($event.dataTransfer?.files)" @paste.capture="check($event.clipboardData?.files)">
    <UChatPrompt
      ref="prompt" v-model="text" :files="files" accept="image/jpeg,image/png,image/heic,image/heif,application/pdf,.heic,.heif" :status="busy ? 'streaming' : 'ready'"
      placeholder="Say what you earned or paid" aria-label="Message" :maxrows="8" :autofocus="false" class="rounded-2xl bg-default p-2" :ui="{ body: 'px-1' }"
      @update:files="attach" @submit="submit"
    >
      <template #files="{ files: chosen, remove }">
        <ul class="flex min-w-0 flex-wrap gap-2" aria-label="Files to send">
          <li v-for="(file, i) in chosen" :key="`${file.name}${file.lastModified}${i}`" class="flex max-w-full items-center gap-1 rounded-lg bg-elevated p-1 ps-3 text-sm">
            <span class="min-w-0 truncate">{{ file.name }}</span>
            <UButton icon="i-lucide-x" color="neutral" variant="ghost" :aria-label="`Remove ${file.name}`" :disabled="busy" @click="remove(i)" />
          </li>
        </ul>
      </template>
      <template #footer="{ open }">
        <UButton ref="paperclip" icon="i-lucide-paperclip" color="neutral" variant="ghost" aria-label="Attach photos or PDFs" @click="refused = null; open()" />
        <UButton v-if="busy" key="stop" icon="i-lucide-square" color="neutral" variant="soft" aria-label="Stop" :disabled="stopping" @click="emit('stop')" />
        <UButton v-else-if="mailLinks" key="fetch" type="submit" icon="i-lucide-mail-search" :label="text.trim().split(/\s+/).length > 1 ? 'Fetch these emails' : 'Fetch this email'" />
        <UButton v-else key="send" type="submit" icon="i-lucide-arrow-up" aria-label="Send" :disabled="!ready" />
      </template>
    </UChatPrompt>
    <div v-if="dragging" class="pointer-events-none fixed inset-0 z-50 p-3" aria-hidden="true">
      <div class="flex size-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-primary bg-default/90 text-highlighted">
        <UIcon name="i-lucide-file-plus" class="size-8 text-primary" />
        <p class="text-lg font-medium">Drop to add</p>
        <p class="text-sm text-muted">Photos and PDFs join your message. Nothing is sent yet.</p>
      </div>
    </div>
    <p v-if="mailLinks" class="text-sm text-muted">Relio fetches it from your mailbox for you to keep. The link is not sent as a message. Add a few words, such as “add this payslip”, and the chat fetches and keeps it for you.</p>
    <p v-if="problem" class="text-sm text-error wrap-anywhere" role="alert">{{ problem }}</p>
    <p v-if="service" class="text-sm text-muted">What you type and attach, and the records it checks, go to {{ service }}, chosen in Settings. Files are kept in Records.</p>
  </div>
</template>
