<script setup lang="ts">
const { personId, locked } = defineProps<{ personId: string, locked: number }>()
const { act, busy } = useAct()
const toast = useToast()
const password = ref('')
const problem = ref<string>()
async function unlock(): Promise<void> {
  problem.value = undefined
  await act(async () => {
    try {
      const { opened, left } = await send<{ opened: number, left: number }>('/api/emails/unlock', 'POST', { person: personId, password: password.value })
      password.value = ''
      toast.add({ title: `${plural(opened, 'email')} unlocked`, description: left ? `${left} still locked. Try another password.` : 'Later ones with this password open by themselves.', color: 'success', icon: 'i-lucide-lock-open' })
    }
    catch (error) { problem.value = problemOf(error) }
  })
}
</script>

<template>
  <form class="space-y-3 rounded-xl bg-elevated p-4" @submit.prevent="unlock">
    <div class="flex gap-3">
      <UIcon name="i-lucide-lock" class="mt-0.5 size-5 shrink-0 text-muted" />
      <div class="min-w-0">
        <p class="font-medium text-highlighted">{{ locked === 1 ? '1 email has a locked file' : `${locked} emails have locked files` }}</p>
        <p class="text-sm text-muted">Type the password once and Relio opens these and later ones. Payslips often use your IC number or birth date.</p>
      </div>
    </div>
    <UFormField :error="problem">
      <div class="flex gap-2">
        <UInput v-model="password" type="password" autocomplete="off" aria-label="Password for the locked files" placeholder="Password" class="min-w-0 grow sm:max-w-xs" maxlength="200" required />
        <UButton type="submit" label="Unlock" color="neutral" variant="outline" class="shrink-0" :loading="busy" />
      </div>
    </UFormField>
  </form>
</template>
