<script setup lang="ts">
const { title, hint, id, initiallyOpen = false } = defineProps<{ title: string, hint?: string, id?: string, initiallyOpen?: boolean }>()
const route = useRoute()
const open = ref(initiallyOpen)
const openIfLinked = (): void => { if (id && route.hash === `#${id}`) open.value = true }
// The server never sees the hash, so opening any earlier would not match the page it sent.
onMounted(openIfLinked)
watch(() => route.hash, openIfLinked)
</script>

<template>
  <UCollapsible :id="id" v-model:open="open" as="section" class="scroll-mt-6">
    <button type="button" class="value-row with-action group min-h-12 w-full py-2 text-left">
      <span class="col-span-2 min-w-0"><span class="block font-medium text-highlighted">{{ title }}</span><span v-if="hint" class="block text-sm text-muted">{{ hint }}</span></span>
      <UIcon name="i-lucide-chevron-down" class="size-5 shrink-0 text-dimmed group-data-[state=open]:rotate-180" />
    </button>
    <template #content><div class="pb-4"><slot /></div></template>
  </UCollapsible>
</template>
