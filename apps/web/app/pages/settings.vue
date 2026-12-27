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
const everyone = computed(() => [
  ...scope.people.value.map(p => ({ id: p.id, name: p.name, birthDate: p.birthDate, child: false, marriedSince: p.id === me.value?.spouseId ? p.marriedSince : null })),
  ...(scope.household.value?.children ?? []).map(c => ({ ...c, child: true, marriedSince: null })),
])
const renaming = ref<{ id: string, name: string, birthDate: string, marriedSince: string } | null>(null)
const change = (p: { id: string, name: string, birthDate: string | null, marriedSince: number | null }): void => {
  renaming.value = { id: p.id, name: p.name, birthDate: p.birthDate ?? '', marriedSince: p.marriedSince ? String(p.marriedSince) : '' }
}
const isSpouse = (id: string): boolean => id === me.value?.spouseId
async function saveName(): Promise<void> {
  const r = renaming.value
  if (!r) return
  const body = { name: r.name, birthDate: r.birthDate || null, ...(isSpouse(r.id) ? { marriedSince: r.marriedSince ? Number(r.marriedSince) : null } : {}) }
  if (!await act(() => send(`/api/people/${r.id}`, 'PATCH', body), 'Saved')) return
  renaming.value = null
  // Someone sent here from the Year page to say when they married goes back to the details they were reading.
  if (route.query.change === 'married' && body.marriedSince) await navigateTo('/year#details')
}
// The Year page sends people here to say when they married.
const route = useRoute()
onMounted(() => {
  const spouse = everyone.value.find(p => isSpouse(p.id))
  if (route.query.change === 'married' && spouse) change(spouse)
})
async function removePerson(): Promise<void> {
  const r = renaming.value
  if (r && await confirm(`Remove ${r.name}?`, 'This cannot be undone.', 'Remove') && await act(() => send(`/api/people/${r.id}`, 'DELETE'), 'Removed')) renaming.value = null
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
  return b.state === 'failed' && b.offsite !== 'failed' ? `The backup on ${when} failed.` : `Last backup ${when}.`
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
          <button type="button" class="flex min-h-12 w-full items-center justify-between gap-4 py-2 text-left" @click="change(p)">
            <span class="min-w-0">{{ p.name }}</span><span class="shrink-0 text-sm text-muted">{{ p.child ? 'Child' : p.id === me?.id ? 'You' : p.marriedSince ? `Spouse since ${p.marriedSince}` : 'Spouse' }}</span>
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

    <EmailAdding />

    <FilePasswords />

    <PhoneAdding />

    <AiReading />

    <section id="rules" class="scroll-mt-6">
      <h2 class="font-medium text-highlighted">Tax rules</h2>
      <NuxtLink to="/rules" class="flex min-h-12 items-center justify-between gap-4 py-2">
        <span class="min-w-0">See or change reliefs, limits and rates</span>
        <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
      </NuxtLink>
    </section>

    <section id="backup" class="scroll-mt-6">
      <h2 class="font-medium text-highlighted">Backup</h2>
      <p class="mt-1 text-sm text-muted">{{ backup }}</p>
      <OffsiteBackup />
    </section>

    <SignInSettings />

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
          <MarriedSince v-if="isSpouse(renaming.id)" v-model="renaming.marriedSince" :focus="route.query.change === 'married'" />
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
