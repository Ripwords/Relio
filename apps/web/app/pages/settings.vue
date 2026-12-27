<script setup lang="ts">
useHead({ title: 'Settings · Relio' })
const scope = await useScope()
if (!scope.person.value) await navigateTo('/')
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
</script>

<template>
  <SettingsLayout>
    <SettingsRow id="people" title="People" :summary="everyone.length === 1 ? 'Just you · Add family' : plural(everyone.length, 'person', 'people')">
      <ul class="divide-y divide-default">
        <li v-for="p in everyone" :key="p.id">
          <button type="button" class="value-row with-action min-h-12 w-full py-2 text-left" @click="change(p)">
            <span class="min-w-0">{{ p.name }}</span><span class="shrink-0 text-sm text-muted">{{ p.child ? 'Child' : p.id === me?.id ? 'You' : p.marriedSince ? `Spouse since ${p.marriedSince}` : 'Spouse' }}</span>
            <UIcon name="i-lucide-pencil" class="row-end" />
          </button>
        </li>
      </ul>
      <div class="mt-3 flex flex-wrap gap-2">
        <UButton v-if="!hasSpouse" label="Add your spouse" color="neutral" variant="outline" @click="adding = 'spouse'" />
        <UButton label="Add a child" color="neutral" variant="outline" @click="adding = 'child'" />
      </div>
    </SettingsRow>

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
  </SettingsLayout>
</template>
