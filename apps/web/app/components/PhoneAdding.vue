<script setup lang="ts">
const { people, person, year } = await useScope()
const { data: keys } = await useFetch('/api/phone-keys', { key: 'phone-keys' })
const { act, busy } = useAct()
const confirm = useConfirm()

const address = ref('')
onMounted(() => { address.value = `${window.location.origin}/api/phone` })
const chosen = ref<string>()
const whose = computed({ get: () => chosen.value ?? person.value?.id, set: (id) => { chosen.value = id } })
/** Held only while this page is open. The server keeps no copy to show again. */
const made = ref<string | null>(null)
const nameOf = (id: string): string => people.value.find(p => p.id === id)?.name ?? ''

const make = (): Promise<boolean> => act(async () => {
  made.value = (await $fetch('/api/phone-keys', { method: 'POST', body: { personId: whose.value } })).key
})
const toast = useToast()
const phoneLink = usePhoneLink()
async function scan(): Promise<void> {
  const who = people.value.find(p => p.id === whose.value)
  if (!who) return
  const sent = await phoneLink(who.id, who.id === person.value?.id ? year.value : who.openYear, people.value.length > 1 ? who.name : undefined)
  if (!sent.length) return
  await refreshNuxtData()
  toast.add({ title: `${plural(sent.length, 'document')} added`, color: 'success', icon: 'i-lucide-check' })
}
async function remove(id: string): Promise<void> {
  if (await confirm('Remove this key?', 'The phone that uses it can no longer add documents. What it added stays.', 'Remove') && await act(() => send(`/api/phone-keys/${id}`, 'DELETE'), 'Removed')) made.value = null
}
</script>

<template>
  <section id="phone" class="scroll-mt-6">
    <h2 class="font-medium text-highlighted">Add from your phone</h2>
    <p class="mt-1 text-sm text-muted">Scan a code with your phone, then take a photo or choose files. Nothing to set up.</p>
    <div class="mt-3 flex flex-wrap gap-2">
      <USelect v-if="people.length > 1" v-model="whose" aria-label="Whose documents" :items="people.map(p => ({ label: `For ${p.name}`, value: p.id }))" class="max-w-full" />
      <UButton label="Show the code" icon="i-lucide-qr-code" @click="scan" />
    </div>
    <div class="mt-4 border-t border-default">
      <FoldSection id="phone-sharing" title="Set up sharing from your phone" hint="Once, to send from any app without a code">
        <h3 class="font-medium text-highlighted">Android phone</h3>
        <ol class="mt-2 list-decimal space-y-2 pl-5">
          <li>Open Relio in Chrome.</li>
          <li>On the right of the address bar, tap <b>More</b>, then <b>Install and create shortcut</b>, then <b>Install</b>.</li>
          <li>In any app, share a photo or PDF and choose <b>Relio</b>.</li>
        </ol>
        <h3 class="mt-6 font-medium text-highlighted">iPhone</h3>
        <ol class="mt-2 list-decimal space-y-3 pl-5">
          <li>In the <b>Shortcuts</b> app, tap the Add button. Tap <b>New Shortcut</b>, then <b>Rename</b>, and type “Add to Relio”.</li>
          <li>Open <b>Details</b>, turn on <b>Show in Share Sheet</b> and tap <b>Done</b>.</li>
          <li>In the new action at the top, tap <b>Any</b>, then <b>Clear</b>. Turn on <b>Images</b> and <b>PDFs</b>, then tap <b>Done</b>.</li>
          <li>
            Tap <b>Add Action</b> and add <b>Get Contents of URL</b>. Paste this as the URL:
            <CopyField :value="address" label="Address" class="mt-2" />
          </li>
          <li>In that action, tap <b>Show More</b> and choose <b>POST</b>.</li>
          <li>
            Under <b>Headers</b>, add one called <b class="whitespace-nowrap">Relio-Key</b>. For its text, paste {{ made ? 'this key:' : 'a key you make here:' }}
            <div v-if="made" class="mt-2 space-y-2">
              <CopyField :value="made" label="Key" />
              <p class="text-sm text-muted">Copy it now. It is not shown again. It can only add documents, never read them.</p>
            </div>
            <div v-else class="mt-2 flex flex-wrap gap-2">
              <USelect v-if="people.length > 1" v-model="whose" aria-label="Whose key" :items="people.map(p => ({ label: `For ${p.name}`, value: p.id }))" class="max-w-full" />
              <UButton label="Make a key" color="neutral" variant="outline" :loading="busy" @click="make" />
            </div>
          </li>
          <li>For <b>Request Body</b>, choose <b>File</b>, then <b>Shortcut Input</b>.</li>
          <li>Add the action <b>Show Notification</b> and put <b>Contents of URL</b> in it. Tap <b>Done</b>.</li>
        </ol>
        <p class="mt-4">To use it, share one photo or PDF, scroll down and tap <b>Add to Relio</b>.</p>
      </FoldSection>
    </div>
    <template v-if="keys?.length">
      <h3 class="mt-4 text-sm font-medium text-muted">iPhone keys</h3>
      <ul class="divide-y divide-default">
        <li v-for="k in keys" :key="k.id" class="flex items-center justify-between gap-3 py-3">
          <div class="min-w-0">
            <p class="wrap-anywhere">{{ nameOf(k.personId) }}</p>
            <p class="text-sm text-muted">Made {{ day(k.madeOn) }}, {{ k.lastUsedOn ? `last used ${day(k.lastUsedOn)}` : 'not used yet' }}</p>
          </div>
          <UButton label="Remove" color="neutral" variant="ghost" class="shrink-0" @click="remove(k.id)" />
        </li>
      </ul>
    </template>
  </section>
</template>
