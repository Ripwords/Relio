<script setup lang="ts">
const emit = defineEmits<{ close: [] }>()
const login = ref('')
const error = ref('')
const busy = ref(false)
const value = ref('')
let timer: ReturnType<typeof setTimeout>
let closed = false
function hide() {
  clearTimeout(timer)
  login.value = ''
  value.value = ''
  error.value = ''
}
function close() {
  closed = true
  hide()
  emit('close')
}
async function reveal() {
  busy.value = true
  error.value = ''
  try {
    const result = await $fetch('/api/offsite/password', { method: 'POST', body: { password: login.value }, cache: 'no-store' })
    if (closed || document.hidden) return
    value.value = result.value
    timer = setTimeout(hide, 60000)
  }
  catch (e) { error.value = problemOf(e) }
  finally { login.value = ''; busy.value = false }
}
function visibility() { if (document.hidden) hide() }
onMounted(() => document.addEventListener('visibilitychange', visibility))
onBeforeUnmount(() => { closed = true; hide(); document.removeEventListener('visibilitychange', visibility) })
</script>

<template>
  <UModal title="Backup password" :description="value ? 'Hidden after one minute or when you leave this tab.' : 'Confirm with the password you use to sign in to Relio.'" @update:open="open => { if (!open) close() }">
    <template #body>
      <div v-if="value" class="space-y-3">
        <CopyField :value="value" label="Backup password" />
        <p class="text-sm text-muted">Save it somewhere safe. Clear your clipboard after pasting.</p>
        <UButton label="Hide" color="neutral" variant="outline" @click="close" />
      </div>
      <form v-else class="space-y-4" @submit.prevent="reveal">
        <UFormField label="Relio sign-in password" :error="error">
          <UInput v-model="login" type="password" autocomplete="current-password" class="w-full" required autofocus />
        </UFormField>
        <UButton type="submit" label="Show backup password" :loading="busy" />
      </form>
    </template>
  </UModal>
</template>
