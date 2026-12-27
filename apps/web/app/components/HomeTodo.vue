<script setup lang="ts">
import type { CheckRow } from '~~/shared/checks'

/** Everything still open, each row a way to where it is done. The first few show at once. One calm line when nothing waits. */
const { lead, rest } = defineProps<{ lead: CheckRow[], rest: CheckRow[], /** What to say when nothing waits. */ calm: string }>()
defineEmits<{ open: [year: number | undefined] }>()
const all = ref(false)
const groups = computed(() => [{ heading: null, rows: all.value ? [...lead, ...rest] : lead }])
</script>

<template>
  <section class="panel" aria-labelledby="home-todo">
    <h2 id="home-todo" class="font-medium text-highlighted">To do</h2>
    <CheckList v-if="lead.length || (all && rest.length)" :groups="groups" @open="year => $emit('open', year)" />
    <p v-else class="mt-1 text-muted">{{ calm }}</p>
    <UButton v-if="rest.length" :label="all ? 'Show less' : lead.length ? `Show all ${lead.length + rest.length}` : `${plural(rest.length, 'thing')} good to know`" :aria-expanded="all" variant="link" class="px-0" @click="all = !all" />
  </section>
</template>
