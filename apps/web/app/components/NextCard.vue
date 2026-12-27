<script setup lang="ts">
import type { YearView } from '~~/server/services/year'
import { sideFlags, type PaidHow } from '~~/shared/side-work'

/** The one question Home asks next, answered where it is asked. Dated steps and everything else that waits have their own places on Home. */
const { view } = defineProps<{ view: YearView }>()
const { act, busy } = useAct()
const editing = ref<string | null>(null)
const source = computed(() => view.sources.find(s => s.id === editing.value))
const next = computed(() => view.next)
const toast = useToast()
/** Answered where it is asked, so no form with other buttons is opened for it. Undo makes it unanswered again. */
const how = ref<PaidHow>()
const { makeJob, busy: making } = useMakeJob()
async function sayWork(sourceId: string, name: string): Promise<void> {
  const [was, work] = [view.sources.find(s => s.id === sourceId), how.value]
  if (!was || !work) return
  how.value = undefined
  if (work === 'job') return void await makeJob(was)
  const back = { isRegular: was.isRegular, isBusiness: was.isBusiness, oneOffReason: was.oneOffReason }
  if (!await act(() => send(`/api/income/${sourceId}`, 'PATCH', sideFlags(work)))) return
  const id = `regular-${sourceId}-${Date.now()}`
  toast.add({ id, title: `${name} is marked as ${{ oneOff: 'a one-off', ongoing: 'ongoing work, not a business', business: 'a business, on Form B' }[work]}`, color: 'success', icon: 'i-lucide-check', duration: 10_000, actions: [{
    label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const,
    onClick: () => { toast.remove(id); void act(() => send(`/api/income/${sourceId}`, 'PATCH', back), 'Put back as it was') },
  }] })
}
</script>

<template>
  <section class="notice" aria-label="Next question">
    <QuestionForm v-if="next.kind === 'question'" :key="JSON.stringify(next.question)" :question="next.question" :view="view" />
    <div v-else-if="next.kind === 'payMissing'" class="space-y-4">
      <h2 class="font-medium text-highlighted">What does {{ next.name }} pay you?</h2>
      <div class="flex flex-wrap gap-2">
        <UButton :to="{ path: '/income', query: { change: 'pay', source: next.sourceId } }" label="Enter monthly pay" />
        <UButton label="I have the EA form" color="neutral" variant="outline" @click="editing = next.sourceId" />
      </div>
    </div>
    <div v-else-if="next.kind === 'sideIncomeMissing'" class="space-y-4">
      <h2 class="font-medium text-highlighted">How much did {{ next.name }} make in {{ view.year }}?</h2>
      <div class="flex flex-wrap gap-2">
        <UButton :to="{ path: '/income', query: { change: 'payment', source: next.sourceId } }" label="Add payments" />
        <UButton label="I only know the total" color="neutral" variant="outline" @click="editing = next.sourceId" />
      </div>
    </div>
    <div v-else-if="next.kind === 'regularMissing'" class="space-y-4">
      <SideWorkChoice v-model="how" :legend="`How are you paid for ${next.name}?`" />
      <UButton label="Save" :disabled="!how" :loading="busy || making" @click="sayWork(next.sourceId, next.name)" />
    </div>
    <div v-else-if="next.kind === 'eaMissing'" class="space-y-4">
      <div><h2 class="font-medium text-highlighted">Add the EA form from {{ next.name }}</h2><p class="mt-1 text-sm text-muted">Employers give it out by the end of February {{ view.year + 1 }}. It replaces the estimate with exact figures.</p></div>
      <UButton label="Enter figures" @click="editing = next.sourceId" />
    </div>
    <div v-else-if="next.kind === 'checkDetails'" class="space-y-4">
      <div><h2 class="font-medium text-highlighted">Is everything for {{ view.year }} the same as {{ next.from }}?</h2><p class="mt-1 text-sm text-muted">Marital status, children and other answers were copied from {{ next.from }}.</p></div>
      <div class="flex flex-wrap gap-2">
        <UButton label="Yes, the same" :loading="busy" @click="act(() => send(`/api/people/${view.person.id}/year/${view.year}`, 'PUT', {}))" />
        <UButton to="/year#details" label="Check them" color="neutral" variant="outline" />
      </div>
    </div>
    <UModal :open="!!source" :title="source?.name" :description="`Figures for ${view.year}`" @update:open="(open: boolean) => { if (!open) editing = null }">
      <template #body><SourceForm v-if="source" :source="source" :year="view.year" ea-open @done="editing = null" /></template>
    </UModal>
  </section>
</template>
