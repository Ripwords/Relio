<script setup lang="ts">
import type { Missing } from '@relio/tax-engine'
import { factKeys } from '@relio/tax-rules'
import type { YearView } from '~~/server/services/year'

/** What the estimate assumes about you, each line changeable. */
const { view, people } = defineProps<{ view: YearView, people: { id: string, name: string }[] }>()
const { act, busy } = useAct()
const editing = ref<Missing | null>(null)
const sharing = ref<string | null>(null)
const mine = ref('100')

const yesNo = (v: boolean | null | undefined): string => v === null || v === undefined ? 'Not answered' : v ? 'Yes' : 'No'
const partner = computed(() => people.find(p => p.id === view.person.spouseId))
const rows = computed(() => {
  const married = view.person.maritalStatus === 'married'
  const hasProperty = view.claims.some(c => c.code === 'HOUSING_LOAN_INTEREST') || view.person.property.priceSen !== null
  return [
    { label: 'Marital status', value: view.person.maritalStatus ? maritalLabels[view.person.maritalStatus] : 'Not answered', question: { key: 'maritalStatus' } as Missing },
    ...factKeys
      .filter(k => k.startsWith('property') ? hasProperty : k.toLowerCase().includes('spouse') ? married : true)
      .map(k => ({ label: factQuestions[k], value: yesNo(view.person.facts[k]), question: view.person.fromSpouse.includes(k) ? null : { key: k } as Missing })),
    ...hasProperty ? [{ label: 'Home price', value: view.person.property.priceSen === null ? 'Not answered' : rm(view.person.property.priceSen), question: { key: 'propertyPrice' } as Missing }] : [],
  ]
})
const childRows = (child: YearView['children'][number]) => [
  { label: 'Studying', value: child.education ? educationLabels[child.education] : 'Not answered', question: { key: 'education', dependentId: child.id } as Missing },
  { label: 'Registered as disabled', value: yesNo(child.isDisabled), question: { key: 'isDisabled', dependentId: child.id } as Missing },
  { label: 'Married', value: yesNo(child.isMarried), question: { key: 'isMarried', dependentId: child.id } as Missing },
]
const shareOf = (child: YearView['children'][number]): number => child.shares[view.person.id] ?? 0

async function saveShare(child: YearView['children'][number]): Promise<void> {
  const share = Number(mine.value)
  const shares = partner.value ? { [view.person.id]: share, [partner.value.id]: 100 - share } : { [view.person.id]: share }
  if (await act(() => send(`/api/children/${child.id}/year/${view.year}`, 'PUT', { shares }), 'Saved')) sharing.value = null
}
</script>

<template>
  <div class="space-y-5">
    <ul class="divide-y divide-default">
      <li v-for="row in rows" :key="row.label">
        <button v-if="row.question" type="button" class="flex min-h-11 w-full items-center justify-between gap-4 py-2 text-left text-sm" @click="editing = row.question">
          <span class="min-w-0">{{ row.label }}</span><span class="shrink-0 text-muted">{{ row.value }}</span>
        </button>
        <div v-else class="flex min-h-11 items-center justify-between gap-4 py-2 text-sm">
          <span class="min-w-0">{{ row.label }}<span class="block text-muted">From {{ partner?.name ?? 'your spouse' }}’s records</span></span>
          <span class="shrink-0 text-muted">{{ row.value }}</span>
        </div>
      </li>
    </ul>
    <section v-for="child in view.children" :key="child.id">
      <h4 class="text-sm font-medium text-highlighted">{{ child.name }}</h4>
      <ul class="divide-y divide-default">
        <li v-for="row in childRows(child)" :key="row.label">
          <button type="button" class="flex min-h-11 w-full items-center justify-between gap-4 py-2 text-left text-sm" @click="editing = row.question">
            <span class="min-w-0">{{ row.label }}</span><span class="text-right text-muted">{{ row.value }}</span>
          </button>
        </li>
        <li>
          <button type="button" class="flex min-h-11 w-full items-center justify-between gap-4 py-2 text-left text-sm" @click="mine = String(shareOf(child)); sharing = child.id">
            <span>Claimed by you</span><span class="text-muted">{{ shareOf(child) }}%</span>
          </button>
          <form v-if="sharing === child.id" class="space-y-3 pb-3" @submit.prevent="saveShare(child)">
            <URadioGroup v-model="mine" :items="[{ label: 'All of it', value: '100' }, { label: 'Half each', value: '50' }, { label: 'None of it', value: '0' }]" />
            <UButton type="submit" label="Save" :loading="busy" />
          </form>
        </li>
      </ul>
    </section>
    <UModal :open="editing !== null" title="Change an answer" :description="`For ${view.year} only`" @update:open="(open: boolean) => { if (!open) editing = null }">
      <template #body><QuestionForm v-if="editing" :question="editing" :view="view" @done="editing = null" /></template>
    </UModal>
  </div>
</template>
