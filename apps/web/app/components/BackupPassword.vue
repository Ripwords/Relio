<script setup lang="ts">
import BackupPasswordModal from './BackupPasswordModal.vue'
import { OFFSITE_GUIDE } from '~~/shared/offsite'

defineProps<{ saved: boolean }>()
const overlay = useOverlay()
const { act, busy } = useAct()
const show = () => overlay.create(BackupPasswordModal, { destroyOnClose: true }).open()
const note = (saved: boolean) => act(() => send('/api/offsite/keys-noted', 'POST', { saved }), saved ? 'Reminder off' : 'Reminder on')
</script>

<template>
  <div class="mt-3 space-y-3">
    <p>The backup password locks both copies. Without it you can’t restore either one. Find it on the server in <b>.env</b> as <b>BACKUP_PASSWORD</b>.</p>
    <div class="flex items-center gap-2">
      <UInput type="text" readonly autocomplete="off" model-value="••••••••••••" aria-label="Hidden backup password" class="min-w-0 grow" />
      <UButton label="Show" icon="i-lucide-eye" color="neutral" variant="outline" @click="show" />
    </div>
    <p>Save it and the original <b>ENCRYPTION_KEY</b> from .env in a password manager or print a copy. Keep both away from this server and your backup account. The key opens your documents.</p>
    <p class="text-muted">Lost your copy? Save it again while this server works. Changing the password alone locks you out. <a class="text-primary underline" :href="OFFSITE_GUIDE + '#lost-password'" target="_blank" rel="noopener">How to start fresh</a></p>
    <UButton :label="saved ? 'Remind me again' : 'I have saved it'" :loading="busy" variant="outline" @click="note(!saved)" />
  </div>
</template>
