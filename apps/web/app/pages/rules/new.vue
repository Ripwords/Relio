<script setup lang="ts">
import type { ReliefFields } from '~~/shared/rules'

useHead({ title: 'Add a relief · Relio' })
const route = useRoute()
const scope = await useScope()
if (!scope.person.value) await navigateTo('/')
const year = Number(route.query.year) || scope.year.value
const { data: rules } = await useFetch('/api/rules/list', { key: 'rules-list', query: { year } })
const { propose, problem, doing } = useRuleChange(year)

const ALONE = 'alone'
const heading = ref(ALONE)
const source = ref('')
/** Only a relief that already holds others can take one more. */
const headings = computed(() => [
  { label: 'Nothing, it stands alone', value: ALONE },
  ...(rules.value?.reliefs ?? []).filter((r, i, all) => r.depth === 0 && (all[i + 1]?.depth ?? 0) > 0).map(r => ({ label: r.name, value: r.target })),
])
const add = (fields: ReliefFields) => propose(
  { action: 'add', parent: heading.value === ALONE ? null : heading.value, fields },
  { title: `Add ${fields.name}?`, action: 'Add', done: 'Added', source: source.value.trim(), to: `/rules?year=${year}` },
)
</script>

<template>
  <div class="mx-auto max-w-xl space-y-6">
    <div>
      <BackToRules :year="year" />
      <h1 class="text-xl font-semibold text-highlighted">Add a relief</h1>
      <p class="mt-1 text-sm text-muted">For {{ year }} only.</p>
    </div>
    <ReliefForm :year="year" :busy="doing !== null" action="Add" @save="add" @input="problem = null">
      <template #after-name>
        <UFormField label="Part of" help="Inside a heading, it also counts towards the heading’s limit."><USelect v-model="heading" :items="headings" class="w-full" /></UFormField>
      </template>
      <RuleSourceField v-model="source" />
      <p v-if="problem" class="text-error" role="alert">{{ problem }}</p>
    </ReliefForm>
  </div>
</template>
