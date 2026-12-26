<script setup lang="ts">
const { unlock } = defineProps<{ unlock: (password: string) => Promise<unknown> }>()
const emit = defineEmits<{ close: [boolean] }>()
const password = ref('')
const problem = ref<string>()
const busy = ref(false)
watch(password, () => { problem.value = undefined })
async function submit(): Promise<void> {
  busy.value = true
  try {
    await unlock(password.value)
    emit('close', true)
  }
  catch (error) { problem.value = problemOf(error) }
  finally { busy.value = false }
}
</script>

<template>
  <UModal title="This file is locked" description="Enter the password for this file so Relio can read it. It is stored encrypted." :close="false" @update:open="(open: boolean) => { if (!open) emit('close', false) }">
    <template #body>
      <form id="unlock-file" @submit.prevent="submit">
        <UFormField label="Password" :error="problem"><SecretInput v-model="password" class="w-full" maxlength="200" required autofocus /></UFormField>
      </form>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="ghost" @click="emit('close', false)" />
        <UButton type="submit" form="unlock-file" label="Unlock and read" :loading="busy" />
      </div>
    </template>
  </UModal>
</template>
