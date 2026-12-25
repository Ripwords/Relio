<script setup lang="ts">
const { title, hint, id } = defineProps<{ title: string, hint?: string, id?: string }>()
const route = useRoute()
const open = ref(false)
const openIfLinked = (): void => { if (id && route.hash === `#${id}`) open.value = true }
// The server never sees the hash, so opening any earlier would not match the page it sent.
onMounted(openIfLinked)
watch(() => route.hash, openIfLinked)
</script>

<template>
  <UCollapsible :id="id" v-model:open="open" as="section" class="scroll-mt-6">
    <button type="button" class="group flex min-h-12 w-full items-center justify-between gap-4 py-2 text-left">
      <span class="min-w-0"><span class="block text-highlighted">{{ title }}</span><span v-if="hint" class="block text-sm text-muted">{{ hint }}</span></span>
      <UIcon name="i-lucide-chevron-down" class="size-5 shrink-0 text-dimmed group-data-[state=open]:rotate-180" />
    </button>
    <template #content><div class="pb-4"><slot /></div></template>
  </UCollapsible>
</template>
