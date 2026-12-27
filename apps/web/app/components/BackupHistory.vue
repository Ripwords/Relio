<script setup lang="ts">
import type { BackupEntry } from '~~/server/services/backup-status'
import { fixes } from '~~/shared/backup'
import { size } from '~~/shared/offsite'

const { history } = defineProps<{ history: BackupEntry[] }>()
const names = { local: 'Local backup', offsite: 'Off-site copy', read: 'Restore test' }
const passed = computed(() => history.filter(r => r.ok))
const failed = computed(() => {
  const groups = new Map<string, { latest: BackupEntry, earlier: BackupEntry[] }>()
  for (const entry of history) {
    if (entry.ok) continue
    const key = entry.kind + '-' + entry.problem
    const group = groups.get(key)
    if (group) group.earlier.push(entry)
    else groups.set(key, { latest: entry, earlier: [] })
  }
  return [...groups.values()]
})
const removed = computed(() => history.reduce((total, r) => total + (r.removed ?? 0), 0))
const facts = (r: BackupEntry) => [
  settingsTime(new Date(r.at)), r.bytes != null ? size(r.bytes) : null,
  r.seconds != null ? r.seconds < 60 ? r.seconds + ' s' : Math.floor(r.seconds / 60) + ' min ' + r.seconds % 60 + ' s' : null,
  r.removed ? r.removed + ' removed' : null,
].filter(Boolean).join(' · ')
</script>

<template>
  <div class="space-y-2">
    <p v-if="!history.length" class="text-muted">Run details appear after the next backup.</p>
    <p v-else-if="history.some(r => r.removed != null)" class="text-muted">{{ removed }} older {{ removed === 1 ? 'copy' : 'copies' }} removed in these runs.</p>
    <div v-for="({ latest: r, earlier }, index) in failed" :key="index" class="border-t border-default py-2">
      <p class="font-medium text-error">{{ names[r.kind] }} failed</p>
      <p class="text-muted">{{ facts(r) }}</p>
      <p>{{ fixes[r.problem ?? 'other'] }}</p>
      <details v-if="earlier.length" class="mt-1 text-muted">
        <summary class="cursor-pointer">{{ earlier.length }} earlier {{ earlier.length === 1 ? 'failure' : 'failures' }} for the same reason</summary>
        <p v-for="(entry, i) in earlier" :key="i">{{ facts(entry) }}</p>
      </details>
    </div>
    <details v-if="passed.length">
      <summary class="cursor-pointer font-medium">{{ failed.length ? '' : 'All ' }}{{ passed.length }} {{ passed.length === 1 ? 'run' : 'runs' }} passed</summary>
      <details v-if="passed.some(r => r.id)" class="mt-2 text-muted">
        <summary class="cursor-pointer">Technical details</summary>
        <template v-for="(r, i) in passed" :key="i">
          <div v-if="r.id" class="mt-3">
            {{ names[r.kind] }} · {{ settingsTime(new Date(r.at)) }}
            <CopyField class="mt-1" :value="r.id" label="Snapshot ID" />
          </div>
        </template>
      </details>
      <div v-for="(r, index) in passed" :key="index" class="grid gap-x-3 border-b border-default py-2 sm:flex sm:justify-between">
        <span>{{ names[r.kind] }}</span><span class="text-muted">{{ facts(r) }}</span>
      </div>
    </details>
  </div>
</template>
