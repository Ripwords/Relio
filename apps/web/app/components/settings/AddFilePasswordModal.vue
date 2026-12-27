<script setup lang="ts">
const emit = defineEmits<{ close: [] }>()
const { personId, choose } = defineProps<{
  people: Scope['people']['value']
  personId?: string
  choose: (id: string) => void
}>()
const { act, busy } = useAct()
const toast = useToast()
const password = ref('')
const whose = ref(personId)
watch(whose, id => { if (id) choose(id) })
async function add(): Promise<void> {
  let added = true
  if (!await act(async () => { added = (await $fetch('/api/file-passwords', { method: 'POST', body: { personId: whose.value, password: password.value } })).added })) return
  toast.add(added ? { title: 'Saved', color: 'success', icon: 'i-lucide-check', duration: 2500 } : { title: 'Already saved', color: 'neutral', icon: 'i-lucide-info', duration: 2500 })
  emit('close')
}
</script>

<template>
  <UModal title="Add a password" description="Relio tries it on locked files." @update:open="(open: boolean) => { if (!open) emit('close') }">
    <template #body>
      <form class="space-y-4" @submit.prevent="add">
        <USelect v-if="people.length > 1" v-model="whose" aria-label="Whose files it opens" :items="people.map(p => ({ label: `For ${p.name}`, value: p.id }))" class="max-w-full" />
        <UFormField label="Password">
          <SecretInput v-model="password" class="w-full" maxlength="200" required autofocus />
        </UFormField>
        <div class="flex justify-end gap-2">
          <UButton label="Cancel" color="neutral" variant="ghost" @click="emit('close')" />
          <UButton type="submit" label="Save" :loading="busy" />
        </div>
      </form>
    </template>
  </UModal>
</template>
