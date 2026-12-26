<script setup lang="ts">
import type { SourceInYear } from '~~/server/services/income'

const { source } = defineProps<{ source: SourceInYear }>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()
const date = ref('')
async function save(): Promise<void> {
  if (await act(() => send(`/api/income/${source.id}`, 'PATCH', { endDate: date.value }), 'Saved')) emit('done')
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="save">
    <UFormField label="Last day" help="Pay is counted up to and including this day. The job stays in your records."><UInput v-model="date" type="date" class="w-full" required :min="source.startDate" autofocus /></UFormField>
    <div class="flex justify-end"><UButton type="submit" label="Save" :loading="busy" /></div>
  </form>
</template>
