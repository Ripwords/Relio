<script setup lang="ts">
import type { IncomeState } from '~~/shared/chat'

const { incomes } = defineProps<{ incomes: IncomeState[] }>()
const { act, busy } = useAct()
const rows = computed(() => incomes.map(i => ({ id: i.id, status: i.status, words: incomeWords(i) })))
const open = computed(() => rows.value.filter(r => r.status === 'open').map(r => r.id))
const add = (ids: string[]) => act(() => finishAll(ids.map(id => () => send(`/api/income-suggestions/${id}/add`, 'POST'))), 'Added')
const dismiss = (id: string) => act(() => send(`/api/income-suggestions/${id}/dismiss`, 'POST'))
</script>

<template>
  <section class="panel">
    <div v-if="open.length" class="mb-2 flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <h3 class="text-sm font-medium text-highlighted">Suggested income</h3>
        <p class="text-sm text-muted">{{ open.length > 1 ? 'They do not count' : 'It does not count' }} until you add {{ open.length > 1 ? 'them' : 'it' }}. If something is wrong, say what in a message.</p>
      </div>
      <UButton v-if="open.length > 1" :label="`Add all ${open.length}`" variant="outline" :loading="busy" @click="add(open)" />
    </div>
    <ul class="divide-y divide-default">
      <li v-for="{ id, status, words } in rows" :key="id" class="value-row with-action py-3 first:pt-0 last:pb-0">
        <div class="min-w-0">
          <p class="wrap-anywhere" :class="status === 'dismissed' ? 'text-muted' : 'text-highlighted'">{{ words.title }}</p>
          <template v-if="status !== 'dismissed'">
            <p v-for="(line, i) in words.lines" :key="i" class="text-sm wrap-anywhere">{{ line }}</p>
            <details v-if="words.entries" class="text-sm">
              <summary class="cursor-pointer py-1">{{ words.entries.summary }}</summary>
              <ul class="space-y-1 ps-4 text-muted">
                <li v-for="(line, i) in words.entries.lines" :key="i" class="wrap-anywhere">{{ line }}</li>
              </ul>
            </details>
          </template>
        </div>
        <div v-if="status === 'open'" class="col-span-2 -mr-2 flex">
          <UButton icon="i-lucide-plus" title="Add" variant="outline" :aria-label="`Add ${words.title}`" :disabled="busy" @click="add([id])" />
          <UButton icon="i-lucide-x" title="Dismiss" color="neutral" variant="ghost" :aria-label="`Dismiss ${words.title}`" :disabled="busy" @click="dismiss(id)" />
        </div>
        <p v-else class="mt-1 text-sm text-muted">{{ status === 'added' ? 'Added' : 'Dismissed' }}</p>
      </li>
    </ul>
  </section>
</template>
