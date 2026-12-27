<script setup lang="ts">
/** What changed in a year's tax rules since the person last looked, said once. */
const { year, changes, revision } = defineProps<{ year: number, changes: string[], revision: number }>()
const { act, busy } = useAct()
</script>

<template>
  <UAlert
    color="neutral" variant="subtle" :title="`The ${year} tax rules changed`"
    :actions="[{ label: 'Got it', size: 'md', color: 'neutral', variant: 'outline', loading: busy, onClick: () => { act(() => send('/api/rules/seen', 'POST', { year, revision })) } }]"
  >
    <template #description>
      <ul class="space-y-1"><li v-for="change in changes" :key="change">{{ change }}</li></ul>
      <p class="mt-2">Your figures already use the new rules.</p>
    </template>
  </UAlert>
</template>
