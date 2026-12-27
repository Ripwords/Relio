<script setup lang="ts">
/**
 * The pay documents a reading failed on, under "Read N payslips". Each says in one line what went wrong and offers what solves it,
 * with the file one press away. Who opens this: someone whose payslip month still shows as missing. Their job: get that month's
 * figures in, by the shortest way that works for this file.
 */
import type { DocumentItem } from '~~/server/services/documents'
import { missingIn, problemLine, type Reading } from '~~/shared/read-problems'
import PayFiguresModal from './PayFiguresModal.vue'

type Service = { id: string, name: string, readsPhotos: boolean, inUse: boolean }
const { items, services, reading = false } = defineProps<{
  items: (DocumentItem & { reading: Reading })[]
  services: Service[]
  /** "Read N payslips" is running, so nothing else is sent meanwhile. */
  reading?: boolean
}>()
const emit = defineEmits<{ open: [id: string] }>()

const reader = computed(() => services.find(s => s.inUse) ?? null)
/** Another saved service that can read pictures, for a scan the one in use cannot read. */
const photoReaders = computed(() => services.filter(s => !s.inUse && s.readsPhotos))
const { act, busy } = useAct()
const jobs = useJobs()
const toast = useToast()
const overlay = useOverlay()
/** The one being worked on, so only its button spins. */
const working = ref<string>()
const passwords = reactive<Record<string, string>>({})

/** What one press solves comes first: a password, then another service, then trying again. What needs typing or a decision is last. */
const ORDER = ['locked', 'scan', 'service', 'unreadable', 'missing', 'notPayslip', 'left'] as const
const rows = computed(() => items.map((d) => {
  const { title } = recordLine(d)
  // Several unread files from one sender look the same, so each is told apart by its file name and its day.
  const when = d.documentDate ? day(d.documentDate) : `added ${day(d.receivedOn)}`
  return { d, title, when, line: problemLine(d.reading, reader.value), problem: d.reading.problem, file: `/api/documents/${d.id}/file` }
}).sort((a, b) => ORDER.indexOf(a.problem) - ORDER.indexOf(b.problem)))

async function run(id: string, work: () => Promise<unknown>, done?: string): Promise<boolean> {
  working.value = id
  try { return await act(work, done) }
  finally { working.value = undefined }
}
const read = (id: string, serviceId?: string): Promise<boolean> =>
  run(id, () => jobs.run(`/api/documents/${id}/read`, serviceId ? { serviceId } : undefined))
/** The password is for this file. Once it opens, the file is read at once. */
async function unlock(id: string): Promise<void> {
  const password = passwords[id] ?? ''
  if (!password) return
  const opened = await run(id, () => send(`/api/documents/${id}/unlock`, 'POST', { password }))
  if (!opened) return
  passwords[id] = ''
  if (reader.value) await read(id)
}
async function typeFigures(d: DocumentItem & { reading: Reading }, title: string): Promise<void> {
  const saved = await overlay.create(PayFiguresModal, { destroyOnClose: true }).open({ item: d, title, missing: d.reading.problem === 'missing' ? missingIn(d.reading.detail) : [] }).result
  if (!saved) return
  await refreshNuxtData()
  const id = `typed-${d.id}`
  toast.add({
    id, title: 'Figures saved', description: 'They count for that month like a payslip that was read.', color: 'success', icon: 'i-lucide-check', duration: 15_000,
    actions: d.pay ? [] : [{ label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const, onClick: () => { toast.remove(id); void act(() => send(`/api/documents/${d.id}/pay`, 'DELETE'), 'Figures removed') } }],
  })
}
async function leave(id: string): Promise<void> {
  if (!await run(id, () => send(`/api/documents/${id}/reading`, 'PUT', { left: true }))) return
  const toastId = `left-${id}`
  toast.add({
    id: toastId, title: 'Left as it is', description: 'It stays in Records as proof of income, and is not read again.', color: 'success', icon: 'i-lucide-check', duration: 15_000,
    actions: [{ label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const, onClick: () => { toast.remove(toastId); void act(() => send(`/api/documents/${id}/reading`, 'PUT', { left: false })) } }],
  })
}
</script>

<template>
  <section class="notice" aria-labelledby="read-problems">
    <h2 id="read-problems" class="row-title">{{ items.length === 1 ? '1 pay document could not be read' : `${items.length} pay documents could not be read` }}</h2>
    <ul class="divide-y divide-default">
      <li v-for="{ d, title, when, line, problem, file } in rows" :key="d.id" class="space-y-2 py-3 last:pb-0" :data-problem="problem">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <p class="row-title">{{ title }} <span class="font-normal text-muted">· {{ when }}</span></p>
            <p class="text-default">{{ line }}</p>
            <p class="wrap-anywhere text-sm text-muted">{{ d.fileName }}</p>
          </div>
          <UButton :to="file" target="_blank" external label="Open" icon="i-lucide-external-link" color="neutral" variant="ghost" class="shrink-0" :aria-label="`Open the file of ${title}, ${when}`" />
        </div>
        <form v-if="problem === 'locked'" class="flex flex-wrap items-start gap-2" @submit.prevent="unlock(d.id)">
          <SecretInput :model-value="passwords[d.id] ?? ''" class="min-w-0 flex-1 basis-full sm:basis-48" maxlength="200" required placeholder="Password" :aria-label="`Password for ${title}, ${when}`" @update:model-value="(typed: string) => { passwords[d.id] = typed }" />
          <UButton type="submit" :label="reader ? 'Unlock and read' : 'Unlock'" color="neutral" variant="outline" :loading="working === d.id" :disabled="busy || reading" />
        </form>
        <div v-else class="flex flex-wrap gap-2">
          <template v-if="problem === 'scan'">
            <UButton v-if="reader?.readsPhotos" label="Try again" color="neutral" variant="outline" :loading="working === d.id" :disabled="busy || reading" @click="read(d.id)" />
            <UButton v-for="s in photoReaders" :key="s.id" :label="`Read with ${s.name}`" color="neutral" variant="outline" :loading="working === d.id" :disabled="busy || reading" @click="read(d.id, s.id)" />
            <UButton label="Enter the figures yourself" color="neutral" variant="outline" :disabled="busy" @click="typeFigures(d, title)" />
          </template>
          <template v-else-if="problem === 'service' || problem === 'unreadable'">
            <UButton label="Try again" color="neutral" variant="outline" :loading="working === d.id" :disabled="busy || reading" @click="read(d.id)" />
            <UButton v-if="d.reading.detail === 'key' || d.reading.detail === 'credit' || d.reading.detail === 'model'" to="/settings#ai-reading" label="Open AI settings" color="neutral" variant="outline" />
            <UButton v-else label="Enter the figures yourself" color="neutral" variant="outline" :disabled="busy" @click="typeFigures(d, title)" />
          </template>
          <template v-else-if="problem === 'notPayslip'">
            <UButton label="Change what it is" color="neutral" variant="outline" @click="emit('open', d.id)" />
            <UButton label="Enter the figures yourself" color="neutral" variant="outline" :disabled="busy" @click="typeFigures(d, title)" />
            <UButton label="Leave it as it is" color="neutral" variant="ghost" :loading="working === d.id" :disabled="busy" @click="leave(d.id)" />
          </template>
          <UButton v-else-if="problem === 'missing'" :label="`Type ${missingIn(d.reading.detail).length === 1 ? 'it' : 'them'} in`" color="neutral" variant="outline" :disabled="busy" @click="typeFigures(d, title)" />
        </div>
      </li>
    </ul>
  </section>
</template>
