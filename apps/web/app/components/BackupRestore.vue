<script setup lang="ts">
import { OFFSITE_GUIDE, type OffsiteProvider } from '~~/shared/offsite'
const { provider } = defineProps<{ provider: OffsiteProvider | 'env' | null }>()
const remote = ref(false)
const moving = ref(false)
const source = computed(() => {
  if (!moving.value) return remote.value ? ' --offsite' : ''
  if (provider === 'google' || provider === 'dropbox') return ' --from ' + provider
  return provider ? ' --offsite' : ''
})
const restore = computed(() => 'docker compose run --rm restore' + source.value)
const copied = ref('')
async function copy(command: string) {
  try { await navigator.clipboard.writeText(command); copied.value = command }
  catch { copied.value = 'manual' }
}
const steps = computed(() => [
  ...(!moving.value ? [{ text: 'Save these steps first. Stop the app and backups in the Relio folder.', command: 'docker compose stop web backup' }] : []),
  { text: 'List copies and check the date. Sign in if asked.', command: restore.value + ' --list' },
  { text: (moving.value ? 'Restore into the empty database.' : 'Only continue if you want to replace current records and restore files.') + ' This uses the latest copy.', command: restore.value + (moving.value ? '' : ' --force') },
  { text: (moving.value && provider === 's3' ? 'Remove the temporary storage settings from .env. ' : '') + 'After success, start Relio and open a document to check the key.', command: 'docker compose up -d' },
])
</script>

<template>
  <div class="mt-3 space-y-3">
    <div class="flex flex-wrap gap-2">
      <UButton label="This server" color="neutral" :variant="moving ? 'outline' : 'soft'" :aria-pressed="!moving" @click="moving = false" />
      <UButton label="New server" color="neutral" :variant="moving ? 'soft' : 'outline'" :aria-pressed="moving" @click="moving = true" />
    </div>
    <template v-if="moving">
      <p>Install Relio without starting it. Set the original BACKUP_PASSWORD and ENCRYPTION_KEY in .env.</p>
      <p v-if="provider === 'google'">Use the same Google client ID, secret and account. Open the address shown, enter the code and allow access each time.</p>
      <p v-else-if="provider === 'dropbox'">Use the same Dropbox app key, secret and account. Allow access and paste the code each time.</p>
      <p v-else-if="provider === 's3'">Set the original bucket as BACKUP_OFFSITE_REPOSITORY and add the AWS keys. <a :href="OFFSITE_GUIDE + '#restore-commands'" target="_blank" rel="noopener" class="text-primary underline">S3 settings</a></p>
      <p v-else-if="provider === 'env'">Bring over BACKUP_OFFSITE_REPOSITORY and its credentials.</p>
      <p v-else>Copy the original backup folder to the new server and set BACKUP_DIR.</p>
    </template>
    <template v-else>
      <p>Keep a separate copy first. Later deletions still apply. To go back, restore the earlier saved copy.</p>
      <UCheckbox v-if="provider" v-model="remote" label="Use the off-site copy instead of the local one" />
    </template>
    <ol class="list-decimal space-y-4 pl-5">
      <li v-for="step in steps" :key="step.command">
        {{ step.text }}
        <div class="mt-1 flex items-center gap-2">
          <code class="min-w-0 grow rounded-md bg-muted p-2 text-sm wrap-anywhere">{{ step.command }}</code>
          <UButton :icon="copied === step.command ? 'i-lucide-check' : 'i-lucide-copy'" color="neutral" variant="outline" aria-label="Copy command" @click="copy(step.command)" />
        </div>
      </li>
    </ol>
    <p>For an older copy, add <code class="whitespace-nowrap">--snapshot ID</code> to the restore command, replacing ID with the one listed.</p>
    <p v-if="copied === 'manual'">Select and copy the command yourself.</p>
    <a class="inline-block text-primary underline" :href="OFFSITE_GUIDE + '#restore-commands'" target="_blank" rel="noopener">Open restore commands outside Relio</a>
  </div>
</template>
