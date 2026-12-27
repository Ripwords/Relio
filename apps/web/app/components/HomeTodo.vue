<script setup lang="ts">
import type { Todo } from '~/utils/home'

/** Everything still open for the year, each a way to where it is done. One calm line when nothing waits. */
defineProps<{ items: Todo[], /** What to say when nothing waits. */ calm: string }>()
defineEmits<{ open: [year: number] }>()
const row = 'flex min-h-14 w-full items-center gap-3 py-2 text-left'
</script>

<template>
  <section aria-labelledby="home-todo">
    <h2 id="home-todo" class="font-medium text-highlighted">To do</h2>
    <ul v-if="items.length" class="mt-1 divide-y divide-default">
      <li v-for="item in items" :key="item.key">
        <component :is="item.to ? resolveComponent('NuxtLink') : 'button'" :to="item.to ?? undefined" :type="item.to ? undefined : 'button'" :class="row" @click="!item.to && item.year ? $emit('open', item.year) : undefined">
          <UIcon :name="item.icon" class="size-5 shrink-0" :class="item.warning ? 'text-warning' : 'text-muted'" />
          <span class="min-w-0 grow"><span class="block text-highlighted">{{ item.label }}</span><span v-if="item.detail" class="block text-sm text-muted wrap-anywhere">{{ item.detail }}</span></span>
          <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
        </component>
      </li>
    </ul>
    <p v-else class="mt-1 text-muted">{{ calm }}</p>
  </section>
</template>
