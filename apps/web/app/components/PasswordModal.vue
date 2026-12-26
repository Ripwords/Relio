<script setup lang="ts">
const { unlock } = defineProps<{ unlock: (password: string) => Promise<unknown> }>()
const emit = defineEmits<{ close: [boolean] }>()
const password = ref('')
const problem = ref<string>()
const busy = ref(false)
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
  <UModal title="This file is locked" description="Type its password once. Relio remembers it, encrypted, for later files with the same one." :close="false" @update:open="(open: boolean) => { if (!open) emit('close', false) }">
    <template #body>
      <form id="unlock-file" @submit.prevent="submit">
        <UFormField label="Password" :error="problem" help="Payslips often use your IC number or birth date."><UInput v-model="password" type="password" autocomplete="off" class="w-full" maxlength="200" required autofocus /></UFormField>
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
