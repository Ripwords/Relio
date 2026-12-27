<script setup lang="ts">
import type { SavedPassword } from '~~/server/services/file-passwords'

const { people, person } = await useScope()
const { data: saved } = await useFetch('/api/file-passwords', { key: 'file-passwords' })
const { act, busy } = useAct()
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

const adding = ref(false)
const password = ref('')
const chosen = ref<string>()
const whose = computed({ get: () => chosen.value ?? person.value?.id, set: (id) => { chosen.value = id } })
function stopAdding(): void {
  adding.value = false
  password.value = ''
}
async function add(): Promise<void> {
  let added = true
  if (!await act(async () => { added = (await $fetch('/api/file-passwords', { method: 'POST', body: { personId: whose.value, password: password.value } })).added })) return
  toast.add(added ? { title: 'Saved', color: 'success', icon: 'i-lucide-check', duration: 2500 } : { title: 'Already saved', color: 'neutral', icon: 'i-lucide-info', duration: 2500 })
  stopAdding()
}
</script>

<template>
  <section id="file-passwords" class="scroll-mt-6">
    <h2 class="font-medium text-highlighted">File passwords</h2>
    <p class="mt-1 text-sm text-muted">
      {{ groups.length
        ? 'Relio tries these on locked files. Removing one keeps what was already read.'
        : 'None saved. Relio saves a password the first time it opens a locked file.' }}
    </p>
    <div v-for="g in groups" :key="g.id">
      <h3 v-if="people.length > 1" class="mt-4 text-sm font-medium text-muted wrap-anywhere">{{ g.name }}</h3>
      <ul class="divide-y divide-default">
        <li v-for="p in g.rows" :key="p.id" class="py-3">
          <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div class="min-w-0 grow basis-48">
              <p class="wrap-anywhere">{{ opensLine(p) }}</p>
              <p v-if="usedLine(p)" class="text-sm text-muted">{{ usedLine(p) }}</p>
            </div>
            <div class="ml-auto flex shrink-0 gap-1">
              <UButton v-if="p.id in shown" label="Hide" aria-label="Hide this password" icon="i-lucide-eye-off" color="neutral" variant="ghost" @click="hide(p.id)" />
              <UButton v-else label="Show" aria-label="Show this password" icon="i-lucide-eye" color="neutral" variant="ghost" @click="show(p)" />
              <UButton label="Remove" aria-label="Remove this password" color="neutral" variant="ghost" @click="remove(p)" />
            </div>
          </div>
          <p v-if="p.id in shown" class="mt-2 rounded-lg bg-elevated px-3 py-2 font-mono whitespace-pre-wrap wrap-anywhere select-all">{{ shown[p.id] }}</p>
        </li>
      </ul>
      <UButton v-if="g.more" :label="`Show ${g.more} more`" color="neutral" variant="link" class="px-0" @click="whole = [...whole, g.id]" />
    </div>
    <form v-if="adding" class="mt-3 space-y-3 rounded-xl border border-default p-3" @submit.prevent="add" @keydown.esc="stopAdding">
      <USelect v-if="people.length > 1" v-model="whose" aria-label="Whose files it opens" :items="people.map(p => ({ label: `For ${p.name}`, value: p.id }))" class="max-w-full" />
      <UFormField label="Password">
        <SecretInput v-model="password" class="w-full" maxlength="200" required autofocus />
      </UFormField>
      <div class="flex justify-end gap-2">
        <UButton label="Cancel" color="neutral" variant="ghost" @click="stopAdding" />
        <UButton type="submit" label="Save" :loading="busy" />
      </div>
    </form>
    <UButton v-else label="Add a password" color="neutral" variant="outline" class="mt-3" @click="adding = true" />
  </section>
</template>
