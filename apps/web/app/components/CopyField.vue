<script setup lang="ts">
const { value, label } = defineProps<{ value: string, label: string }>()
const toast = useToast()
const box = useTemplateRef('box')
const copied = ref(false)
watch(() => value, () => { copied.value = false })
async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(value)
    copied.value = true
  }
  catch {
    // Browsers only allow this over HTTPS.
    box.value?.inputRef?.select()
    toast.add({ title: 'Copy the selected text yourself.', color: 'info', icon: 'i-lucide-copy' })
  }
}
</script>

<template>
  <div class="flex items-center gap-2">
    <UInput ref="box" :model-value="value" readonly :aria-label="label" class="min-w-0 grow" />
    <UButton :label="copied ? 'Copied' : 'Copy'" :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'" color="neutral" variant="outline" class="shrink-0" :aria-label="`${copied ? 'Copied' : 'Copy'} ${label.toLowerCase()}`" @click="copy" />
  </div>
</template>
