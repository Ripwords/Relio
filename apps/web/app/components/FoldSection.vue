<script setup lang="ts">
const { title, hint, amount, id, initiallyOpen = false } = defineProps<{ title: string, hint?: string, amount?: string, id?: string, initiallyOpen?: boolean }>()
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
      <span class="min-w-0" :class="{ 'col-span-2': !amount }"><span class="block font-medium text-highlighted">{{ title }}</span><span v-if="hint" class="block text-sm text-muted">{{ hint }}</span></span>
      <span v-if="amount" class="money font-semibold text-highlighted">{{ amount }}</span>
      <UIcon name="i-lucide-chevron-down" class="row-end group-data-[state=open]:rotate-180" />
    </button>
    <template #content><div class="pb-4"><slot /></div></template>
  </UCollapsible>
</template>
