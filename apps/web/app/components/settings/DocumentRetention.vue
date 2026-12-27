<script setup lang="ts">
const scope = await useScope()
const { data: retention } = await useFetch('/api/retention', { key: 'retention' })
const { act, busy } = useAct()
const confirm = useConfirm()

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
</script>

<template>
  <SettingsRow id="keeping" title="Keeping documents" :warning="!!retention?.review" :summary="retention?.review ? 'Review older documents' : '7 years after the filing year'">
    <p class="text-sm text-muted">Nothing is deleted without asking you.</p>
    <div v-if="retention?.review" class="mt-3 space-y-3">
      <p>Download a copy before you decide.</p>
      <ul class="space-y-1">
        <li v-for="g in retention.review.groups" :key="`${g.personId}${g.year}`" class="flex items-center justify-between gap-3">
          <span class="min-w-0">{{ personName(g.personId) }}{{ g.year }}, {{ plural(g.count, 'document') }}</span>
          <UButton :to="`/api/export?person=${g.personId}&year=${g.year}`" external label="Download" icon="i-lucide-download" color="neutral" variant="ghost" class="shrink-0" />
        </li>
      </ul>
      <div class="flex flex-wrap gap-2">
        <UButton label="Keep them another year" variant="outline" :loading="busy" @click="act(() => send('/api/retention/review', 'POST', { answer: 'keep' }), 'Kept')" />
        <UButton label="Move to bin" color="neutral" variant="outline" @click="binOld" />
      </div>
    </div>
    <ul v-if="retention?.years.length" class="mt-2 divide-y divide-default">
      <li v-for="y in retention.years" :key="`${y.personId}${y.year}`" class="flex items-center justify-between gap-3 py-3">
        <div class="min-w-0">
          <p>{{ personName(y.personId) }}{{ y.year }}</p>
          <p class="text-sm text-muted">{{ plural(y.count, 'document') }}, {{ y.holds.length ? `kept for: ${y.holds.map(h => reasons[h.reason].toLowerCase()).join(', ')}` : y.keepUntil ? `kept until ${day(y.keepUntil)}` : 'kept until you file' }}</p>
        </div>
        <UButton v-if="y.holds[0]" label="Stop holding" color="neutral" variant="ghost" class="shrink-0" @click="act(() => send(`/api/holds/${y.holds[0]?.id}`, 'DELETE'), 'No longer held')" />
        <UButton v-else label="Keep longer" color="neutral" variant="ghost" class="shrink-0" @click="holding = { personId: y.personId, year: y.year }" />
      </li>
    </ul>
    <UModal :open="holding !== null" :title="`Keep ${holding?.year ?? ''} longer`" description="These documents stay until you stop holding them." @update:open="(o: boolean) => { if (!o) holding = null }">
      <template #body>
        <form class="space-y-4" @submit.prevent="hold">
          <UFormField label="Why?"><URadioGroup v-model="reason" :items="Object.entries(reasons).map(([value, label]) => ({ label, value }))" /></UFormField>
          <UButton type="submit" label="Keep them" block :loading="busy" />
        </form>
      </template>
    </UModal>
  </SettingsRow>
</template>
