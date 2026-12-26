<script setup lang="ts">
const { file, address } = defineProps<{ file: EmailFiles[number], address: string }>()
const emit = defineEmits<{ unlocked: [EmailFiles] }>()
const password = ref('')
const problem = ref<string>()
const busy = ref(false)
watch(password, () => { problem.value = undefined })
async function unlock(): Promise<void> {
  if (busy.value) return
  busy.value = true
  problem.value = undefined
  try { emit('unlocked', await send<EmailFiles>(`${address}/unlock`, 'POST', { password: password.value })) }
  catch (error) { problem.value = problemOf(error) }
  finally { busy.value = false }
}
</script>

<template>
  <div :class="{ 'space-y-3 rounded-xl border border-default p-3': file.locked }">
    <UButton
      :to="address" target="_blank" external block color="neutral" :variant="file.locked ? 'ghost' : 'outline'"
      :icon="file.locked ? 'i-lucide-lock' : 'i-lucide-file-text'" trailing-icon="i-lucide-external-link" :label="file.name" :ui="{ base: 'justify-start', label: 'grow text-left truncate' }"
    />
    <form v-if="file.locked" @submit.prevent="unlock">
      <UFormField label="Password for this file" :error="problem">
        <div class="flex gap-2">
          <SecretInput v-model="password" class="min-w-0 grow" maxlength="200" required />
          <UButton type="submit" label="Unlock" color="neutral" variant="outline" :loading="busy" />
        </div>
      </UFormField>
    </form>
  </div>
</template>
