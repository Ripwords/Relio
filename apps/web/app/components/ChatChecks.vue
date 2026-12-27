<script setup lang="ts">
import { checkRows, checksSummary, nothingFound, type ChecksResult } from '~~/shared/checks'

/** What a check of one year found, as it was when the reply was written. */
const { result } = defineProps<{ result: ChecksResult }>()
const emit = defineEmits<{ open: [year: number] }>()
const groups = computed(() => checkRows(result.findings))
</script>

<template>
  <p v-if="!result.findings.length" class="text-muted">{{ nothingFound(result.year) }}</p>
  <section v-else class="rounded-xl border border-default px-4 pt-4 pb-1" :aria-label="`Checks for ${result.year}`">
    <h3 class="text-sm font-medium text-highlighted">Checked {{ result.year }}</h3>
    <p class="text-sm text-muted">{{ checksSummary(result.findings) }}</p>
    <CheckList :groups="groups" @open="year => emit('open', year ?? result.year)" />
  </section>
</template>
