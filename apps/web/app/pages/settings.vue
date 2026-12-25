<script setup lang="ts">
useHead({ title: 'Settings · Relio' })
const scope = await useScope()
if (!scope.person.value) await navigateTo('/')
const { data: settings } = await useFetch('/api/settings', { key: 'settings' })
const { data: retention } = await useFetch('/api/retention', { key: 'retention' })
const { act, busy } = useAct()
const confirm = useConfirm()

const adding = ref<'spouse' | 'child' | null>(null)
const me = computed(() => scope.people.value[0])
const hasSpouse = computed(() => scope.people.value.some(p => p.id === me.value?.spouseId))
const everyone = computed(() => [...scope.people.value.map(p => ({ ...p, child: false })), ...(scope.household.value?.children ?? []).map(c => ({ ...c, child: true }))])
const renaming = ref<{ id: string, name: string, birthDate: string } | null>(null)
async function saveName(): Promise<void> {
  const r = renaming.value
  if (r && await act(() => send(`/api/people/${r.id}`, 'PATCH', { name: r.name, birthDate: r.birthDate || null }), 'Saved')) renaming.value = null
}
async function removePerson(): Promise<void> {
  const r = renaming.value
  if (r && await confirm(`Remove ${r.name}?`, 'This cannot be undone.', 'Remove') && await act(() => send(`/api/people/${r.id}`, 'DELETE'), 'Removed')) renaming.value = null
}

const key = ref('')
async function saveKey(): Promise<void> {
  if (await act(() => send('/api/settings/provider-key', 'PUT', { key: key.value.trim() }), 'Reading is on')) key.value = ''
}

const holding = ref<{ personId: string, year: number } | null>(null)
const reason = ref<'audit' | 'property' | 'other'>('audit')
const reasons = { audit: 'Tax audit or appeal', property: 'Property I still own', other: 'Another reason' } as const
async function hold(): Promise<void> {
  if (await act(() => send('/api/holds', 'POST', { ...holding.value, reason: reason.value, note: null }), 'Kept until you say otherwise')) holding.value = null
}
const personName = (id: string): string => scope.people.value.length > 1 ? `${scope.people.value.find(p => p.id === id)?.name ?? ''}, ` : ''
async function binOld(): Promise<void> {
  if (await confirm('Move these documents to the bin?', 'They are deleted for good after 30 days. Download a copy first if you may need them.', 'Move to bin')) await act(() => send('/api/retention/review', 'POST', { answer: 'binned' }), 'Moved to the bin')
}
const backup = computed(() => {
  const b = settings.value?.backup
  if (!b || b.state === 'none') return 'No backup has run yet.'
  const when = day(b.finishedAt)
  const away = b.offsite === 'off' ? ' There is no copy away from this server.' : b.offsite === 'failed' ? ' The copy away from this server failed.' : ' A copy is kept away from this server.'
  return `${b.state === 'failed' ? `The backup on ${when} failed.` : `Last backup ${when}.`}${away}`
})
async function signOut(): Promise<void> {
  await send('/api/logout', 'POST')
  window.location.assign('/login')
}
</script>

<template>
  <div class="mx-auto max-w-xl space-y-10">
    <h1 class="text-xl font-semibold text-highlighted">Settings</h1>

    <section>
      <h2 class="font-medium text-highlighted">People</h2>
      <ul class="divide-y divide-default">
        <li v-for="p in everyone" :key="p.id">
          <button type="button" class="flex min-h-12 w-full items-center justify-between gap-4 py-2 text-left" @click="renaming = { id: p.id, name: p.name, birthDate: p.birthDate ?? '' }">
            <span class="min-w-0">{{ p.name }}</span><span class="shrink-0 text-sm text-muted">{{ p.child ? 'Child' : p.id === me?.id ? 'You' : 'Spouse' }}</span>
          </button>
        </li>
      </ul>
      <div class="mt-3 flex flex-wrap gap-2">
        <UButton v-if="!hasSpouse" label="Add your spouse" color="neutral" variant="outline" @click="adding = 'spouse'" />
        <UButton label="Add a child" color="neutral" variant="outline" @click="adding = 'child'" />
      </div>
    </section>

    <section id="keeping" class="scroll-mt-6">
      <h2 class="font-medium text-highlighted">Keeping documents</h2>
      <p class="mt-1 text-sm text-muted">Documents are kept for 7 years after the year you file. Nothing is deleted without asking you.</p>
      <div v-if="retention?.review" class="mt-4 space-y-3 rounded-xl bg-elevated p-4">
        <p>Some documents have been kept long enough. Download a copy before you decide.</p>
        <ul class="space-y-1">
          <li v-for="g in retention.review.groups" :key="`${g.personId}${g.year}`" class="flex items-center justify-between gap-3">
            <span class="min-w-0">{{ personName(g.personId) }}{{ g.year }}, {{ plural(g.count, 'document') }}</span>
            <UButton :to="`/api/export?person=${g.personId}&year=${g.year}`" external label="Download" icon="i-lucide-download" color="neutral" variant="ghost" />
          </li>
        </ul>
        <div class="flex flex-wrap gap-2">
          <UButton label="Keep them another year" :loading="busy" @click="act(() => send('/api/retention/review', 'POST', { answer: 'keep' }), 'Kept')" />
          <UButton label="Move to bin" color="neutral" variant="outline" @click="binOld" />
        </div>
      </div>
      <ul v-if="retention?.years.length" class="mt-2 divide-y divide-default">
        <li v-for="y in retention.years" :key="`${y.personId}${y.year}`" class="flex items-center justify-between gap-3 py-3">
          <div class="min-w-0">
            <p>{{ personName(y.personId) }}{{ y.year }}</p>
            <p class="text-sm text-muted">{{ plural(y.count, 'document') }}, {{ y.holds.length ? `kept for: ${y.holds.map(h => reasons[h.reason].toLowerCase()).join(', ')}` : y.keepUntil ? `kept until ${day(y.keepUntil)}` : 'kept until you file' }}</p>
          </div>
          <UButton v-if="y.holds[0]" label="Stop holding" color="neutral" variant="ghost" @click="act(() => send(`/api/holds/${y.holds[0]?.id}`, 'DELETE'), 'No longer held')" />
          <UButton v-else label="Keep longer" color="neutral" variant="ghost" @click="holding = { personId: y.personId, year: y.year }" />
        </li>
      </ul>
    </section>

    <section>
      <h2 class="font-medium text-highlighted">Reading receipts</h2>
      <template v-if="settings?.readingOn">
        <p class="mt-1 text-sm text-muted">On. A document is sent to Anthropic only when you choose “Read the details for me” on it.</p>
        <UButton label="Turn off" color="neutral" variant="outline" class="mt-3" :loading="busy" @click="act(() => send('/api/settings/provider-key', 'PUT', { key: null }), 'Reading is off')" />
      </template>
      <form v-else class="mt-1 space-y-3" @submit.prevent="saveKey">
        <p class="text-sm text-muted">Fills in the shop, date and total for you. Each receipt you ask it to read is sent to Anthropic, which may keep it for up to 30 days. It needs an Anthropic API key, and you pay Anthropic for what you use.</p>
        <UFormField label="Anthropic API key"><UInput v-model="key" type="password" autocomplete="off" class="w-full" required /></UFormField>
        <UButton type="submit" label="Turn on" color="neutral" variant="outline" :loading="busy" />
      </form>
    </section>

    <RuleUpdates />

    <section id="backup" class="scroll-mt-6">
      <h2 class="font-medium text-highlighted">Backup</h2>
      <p class="mt-1 text-sm text-muted">{{ backup }}</p>
    </section>

    <UButton label="Sign out" icon="i-lucide-log-out" color="neutral" variant="outline" @click="signOut" />

    <UModal :open="adding !== null" :title="adding === 'child' ? 'Add a child' : 'Add your spouse'" :description="adding === 'child' ? 'For the child reliefs.' : 'To compare filing together and separately.'" @update:open="(o: boolean) => { if (!o) adding = null }">
      <template #body>
        <PersonForm v-if="adding === 'child'" role="child" :claimed-by="scope.person.value?.id" submit="Add child" @done="adding = null" />
        <PersonForm v-else-if="adding" role="taxpayer" :spouse-of="me?.id" submit="Add spouse" @done="adding = null" />
      </template>
    </UModal>
    <UModal :open="renaming !== null" title="Change details" :description="renaming?.name" @update:open="(o: boolean) => { if (!o) renaming = null }">
      <template #body>
        <form v-if="renaming" class="space-y-4" @submit.prevent="saveName">
          <UFormField label="Name"><UInput v-model="renaming.name" class="w-full" required maxlength="120" /></UFormField>
          <UFormField label="Date of birth"><UInput v-model="renaming.birthDate" type="date" class="w-full" /></UFormField>
          <div class="flex justify-between gap-2">
            <UButton v-if="renaming.id !== me?.id" label="Remove" color="error" variant="ghost" @click="removePerson" />
            <UButton type="submit" label="Save" class="ml-auto" :loading="busy" />
          </div>
        </form>
      </template>
    </UModal>
    <UModal :open="holding !== null" :title="`Keep ${holding?.year ?? ''} longer`" description="These documents stay until you stop holding them." @update:open="(o: boolean) => { if (!o) holding = null }">
      <template #body>
        <form class="space-y-4" @submit.prevent="hold">
          <UFormField label="Why?"><URadioGroup v-model="reason" :items="Object.entries(reasons).map(([value, label]) => ({ label, value }))" /></UFormField>
          <UButton type="submit" label="Keep them" block :loading="busy" />
        </form>
      </template>
    </UModal>
  </div>
</template>
