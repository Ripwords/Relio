<script setup lang="ts">
import type { YearView } from '~~/server/services/year'

const { view, today } = defineProps<{ view: YearView, today: string }>()
const over = computed(() => today > `${view.year}-12-31`)
const { act, busy } = useAct()
const editing = ref<string | null>(null)
const source = computed(() => view.sources.find(s => s.id === editing.value))
const next = computed(() => view.next)
</script>

<template>
  <section v-if="!['confirmClaims', 'sortDocuments', 'done'].includes(next.kind)" class="rounded-xl bg-elevated p-5" aria-label="Next">
    <QuestionForm v-if="next.kind === 'question'" :key="JSON.stringify(next.question)" :question="next.question" :view="view" />
    <div v-else-if="next.kind === 'addIncome'" class="space-y-4">
      <div><h2 class="font-medium text-highlighted">Add your income for {{ view.year }}</h2><p class="mt-1 text-sm text-muted">{{ over ? `A job, side income, or anything else you were paid for in ${view.year}. Its receipts and payslips go in Records.` : 'A job, side income, or anything else you were paid for.' }}</p></div>
      <UButton to="/income?change=add" label="Add income" />
    </div>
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
      <h2 class="font-medium text-highlighted">Do you do {{ next.name }} regularly?</h2>
      <UButton label="Answer" @click="editing = next.sourceId" />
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
    <div v-else-if="next.kind === 'file' && view.filing === 'late'" class="space-y-4">
      <div>
        <h2 class="font-medium text-highlighted">Form {{ view.form }} was due by {{ day(view.dueOnline ?? view.due) }}</h2>
        <p class="mt-1 text-sm text-muted">If you have filed it, mark it as filed. If not, file it soon, because LHDN can charge a penalty.</p>
      </div>
      <UButton to="/year#file" label="See the figures" />
    </div>
    <div v-else-if="next.kind === 'file'" class="space-y-4">
      <div>
        <h2 class="font-medium text-highlighted">File Form {{ view.form }} by {{ day(view.due) }}</h2>
        <p v-if="view.dueOnline && view.dueOnline !== view.due" class="mt-1 text-sm text-muted">Online filing on MyTax is accepted until {{ day(view.dueOnline) }}.</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <UButton to="/year#file" label="See the figures" />
        <UButton :to="`/api/reminder?person=${view.person.id}&year=${view.year}`" external label="Add to calendar" icon="i-lucide-calendar-plus" color="neutral" variant="outline" />
      </div>
    </div>
    <div v-else-if="next.kind === 'filedChanged'" class="space-y-4">
      <div><h2 class="font-medium text-highlighted">Your records changed after you filed</h2><p class="mt-1 text-sm text-muted">The filed figures are kept as they were. If the return needs correcting, amend it on MyTax.</p></div>
      <UButton to="/year#file" label="Compare" color="neutral" variant="outline" />
    </div>
    <div v-else>
      <h2 class="font-medium text-highlighted">Nothing to do right now</h2>
      <p class="mt-1 text-sm text-muted">{{ over ? `Receipts and payslips dated ${view.year} can still be added.` : 'Add receipts as you get them.' }}</p>
    </div>
    <UModal :open="!!source" :title="source?.name" :description="`Figures for ${view.year}`" @update:open="(open: boolean) => { if (!open) editing = null }">
      <template #body><SourceForm v-if="source" :source="source" :year="view.year" ea-open @done="editing = null" /></template>
    </UModal>
  </section>
</template>
