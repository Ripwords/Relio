<script setup lang="ts">
import type { YearView } from '~~/server/services/year'

const props = defineProps<{ view: YearView }>()
const { data } = useFetch('/api/rules/changes', { key: 'rule-changes', query: { year: computed(() => props.view.year) } })
const { act, busy } = useAct()

const reminder = computed(() => {
  if (data.value?.reminder === 'pages') return { title: 'Income tax news', description: 'The Ministry of Finance or LHDN has published something that may change the rules.' }
  if (data.value?.reminder === 'lhdn') return { title: 'Time to look at LHDN’s site', description: 'Relio has not been able to check the tax reliefs there for a month.' }
  if (data.value?.reminder === 'law') return { title: 'A weekly check has stopped working', description: 'For a month, Relio has not been able to check whether the provisional tax rules have become law.' }
  return null
})
</script>

<template>
  <template v-if="data && !view.filed">
    <UAlert
      v-if="data.changes.length" color="neutral" variant="subtle" :title="`The ${view.year} tax rules changed`"
      :actions="[{ label: 'Got it', size: 'md', color: 'neutral', variant: 'outline', loading: busy, onClick: () => { act(() => send('/api/rules/seen', 'POST', { year: view.year, revision: data?.revision })) } }]"
    >
      <template #description>
        <ul class="space-y-1"><li v-for="change in data.changes" :key="change">{{ change }}</li></ul>
        <p class="mt-2">Your figures already use the new rules.</p>
      </template>
    </UAlert>
    <UAlert
      v-else-if="reminder" color="neutral" variant="subtle" :title="reminder.title" :description="reminder.description"
      :actions="[{ label: 'Take a look', size: 'md', to: '/rules#news', color: 'neutral', variant: 'outline' }]"
    />
  </template>
</template>
