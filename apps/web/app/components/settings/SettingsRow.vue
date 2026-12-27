<script setup lang="ts">
const { id, action = false, alias } = defineProps<{
  id: string
  title: string
  summary: string
  warning?: boolean
  /** First-use rows with one action go straight to the form. */
  action?: boolean
  alias?: string
}>()
const emit = defineEmits<{ start: [], collapse: [] }>()
const route = useRoute()
const expanded = ref(false)
function toggle(): void {
  if (action) return emit('start')
  expanded.value = !expanded.value
  if (!expanded.value) emit('collapse')
}
function linked(): void {
  if (action) return
  if (route.hash === '#' + id) expanded.value = true
  if (alias && route.hash === '#' + alias) {
    expanded.value = true
    // The nested target was hidden when the router first tried to scroll to it.
    nextTick(() => document.getElementById(alias)?.scrollIntoView())
  }
}
// The URL fragment is available only in the browser.
onMounted(linked)
watch(() => route.hash, linked)
</script>

<template>
  <section :id="id" class="scroll-mt-6">
    <h3>
      <button type="button" class="settings-row group" :aria-expanded="action ? undefined : expanded" :aria-controls="action ? undefined : id + '-content'" @click="toggle">
        <span class="font-medium text-highlighted group-hover:text-primary">{{ title }}</span>
        <span class="min-w-0 text-sm wrap-anywhere" :class="warning ? 'text-warning' : action ? 'text-primary' : 'text-muted'">{{ summary }}</span>
        <UIcon :name="action ? 'i-lucide-plus' : 'i-lucide-chevron-down'" class="size-5 text-muted" :class="{ 'rotate-180': expanded && !action }" />
      </button>
    </h3>
    <div v-if="!action" v-show="expanded" :id="id + '-content'" class="pb-4 wrap-anywhere">
      <slot />
    </div>
  </section>
</template>
