<script setup lang="ts">
import AddFilePasswordModal from './settings/AddFilePasswordModal.vue'
import type { SavedPassword } from '~~/server/services/file-passwords'

const { people, person } = await useScope()
const { data: saved } = await useFetch('/api/file-passwords', { key: 'file-passwords' })
const { act } = useAct()
const toast = useToast()

/** Only the people who have one, each with their own. */
const groups = computed(() => people.value.map(p => ({ ...p, passwords: (saved.value ?? []).filter(s => s.personId === p.id) })).filter(g => g.passwords.length)
  .map(g => ({ ...g, ...firstRows(g.passwords, whole.value.includes(g.id)) })))
/** The people whose whole list was asked for. */
const whole = ref<string[]>([])

/** Passwords someone asked to see. Each is fetched when asked for, and dropped again on Hide. */
const shown = ref<Record<string, string>>({})
function hide(id: string): void {
  shown.value = Object.fromEntries(Object.entries(shown.value).filter(([key]) => key !== id))
}
async function show(p: SavedPassword): Promise<void> {
  await act(async () => {
    const { password } = await $fetch(`/api/file-passwords/${p.id}/show`, { method: 'POST', body: { personId: p.personId } })
    shown.value = { ...shown.value, [p.id]: password }
  })
}

async function remove(p: SavedPassword): Promise<void> {
  if (!await act(() => send(`/api/file-passwords/${p.id}?personId=${p.personId}`, 'DELETE'))) return
  hide(p.id)
  const putBack = (): void => { void act(() => send(`/api/file-passwords/${p.id}/restore`, 'POST', { personId: p.personId }), 'Put back') }
  toast.add({ title: 'Password removed', description: opensLine(p), ui: { description: 'wrap-anywhere' }, color: 'success', icon: 'i-lucide-check', duration: 10_000, actions: [{ label: 'Undo', size: 'md', color: 'neutral', variant: 'outline', onClick: putBack }] })
}

const overlay = useOverlay()
const chosen = ref<string>()
function start(): void {
  overlay.create(AddFilePasswordModal, { destroyOnClose: true }).open({
    people: people.value, personId: chosen.value ?? person.value?.id,
    choose: id => { chosen.value = id },
  })
}
</script>

<template>
  <SettingsRow
    id="file-passwords" title="File passwords" :summary="saved?.length ? `${saved.length} saved` : 'Add a password'"
    :action="!saved?.length" @start="start" @collapse="shown = {}"
  >
    <div v-for="g in groups" :key="g.id">
      <h3 v-if="people.length > 1" class="mt-4 text-sm font-medium text-muted wrap-anywhere">{{ g.name }}</h3>
      <ul class="divide-y divide-default">
        <li v-for="p in g.rows" :key="p.id" class="py-3">
          <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div class="min-w-0 grow basis-36">
              <p class="wrap-anywhere">{{ opensLine(p) }}</p>
              <p v-if="usedLine(p)" class="text-sm text-muted">{{ usedLine(p) }}</p>
            </div>
            <div class="ml-auto flex shrink-0 gap-1">
              <UButton v-if="p.id in shown" label="Hide" aria-label="Hide this password" icon="i-lucide-eye-off" :ui="{ label: 'hidden sm:inline' }" color="neutral" variant="ghost" @click="hide(p.id)" />
              <UButton v-else label="Show" aria-label="Show this password" icon="i-lucide-eye" :ui="{ label: 'hidden sm:inline' }" color="neutral" variant="ghost" @click="show(p)" />
              <UButton label="Remove" aria-label="Remove this password" color="neutral" variant="ghost" @click="remove(p)" />
            </div>
          </div>
          <p v-if="p.id in shown" class="mt-2 rounded-lg bg-elevated px-3 py-2 font-mono whitespace-pre-wrap wrap-anywhere select-all">{{ shown[p.id] }}</p>
        </li>
      </ul>
      <UButton v-if="g.more" :label="`Show ${g.more} more`" color="neutral" variant="link" class="px-0" @click="whole = [...whole, g.id]" />
    </div>
    <UButton label="Add a password" color="neutral" variant="outline" class="mt-3" @click="start" />
  </SettingsRow>
</template>
