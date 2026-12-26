<script setup lang="ts">
const { personId, year, paidSen } = defineProps<{ personId: string, year: number, paidSen: number | null }>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()
const sen = ref(paidSen)
async function save(): Promise<void> {
  if (await act(() => send(`/api/people/${personId}/year/${year}/instalments`, 'PUT', { sen: sen.value }), 'Saved')) emit('done')
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="save">
    <UFormField :label="`Paid for ${year} so far`" :help="`Add up the ones for ${year}. The last one can fall in January ${year + 1}. Leave this empty if there were none.`"><MoneyInput v-model="sen" autofocus /></UFormField>
    <div class="flex justify-end"><UButton type="submit" label="Save" :loading="busy" /></div>
  </form>
</template>
