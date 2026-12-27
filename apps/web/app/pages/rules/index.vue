<script setup lang="ts">
import type { RuleRow } from '~~/shared/rules'

useHead({ title: 'Tax rules · Relio' })
const route = useRoute()
const scope = await useScope()
if (!scope.person.value) await navigateTo('/')
const { reading } = useRuleReading()
const { act, busy } = useAct()

const year = computed({
  get: () => Number(route.query.year) || scope.year.value,
  set: (value) => { void navigateTo({ query: { year: value } }, { replace: true }) },
})
const [{ data: rules, error }, { data: drafts }] = await Promise.all([
  useFetch('/api/rules/list', { key: 'rules-list', query: { year } }),
  useFetch('/api/rules/drafts', { key: 'rule-drafts' }),
])

const linkTo = (row: RuleRow) => ({ path: `/rules/${row.target}`, query: { year: year.value } })
const noteOf = (row: RuleRow): string | null => [row.off && 'Switched off', row.own ? 'Added by you' : row.changed && !row.off && 'Changed by you'].filter(Boolean).join(', ') || null
const conflicts = computed(() => rules.value ? [...rules.value.reliefs, ...rules.value.others].filter(r => r.conflict) : [])
const groups = computed(() => rules.value ? [{ title: 'Reliefs', rows: rules.value.reliefs }, { title: 'Rates, rebates and donations', rows: rules.value.others }] : [])
const foundIn = (count: number): string => count ? `${plural(count, 'change')} to check` : 'No changes to use'
</script>

<template>
  <div class="page-stack">
    <div class="space-y-3">
      <div class="page-head">
        <h1 class="text-xl font-semibold text-highlighted">Tax rules</h1>
        <USelect v-if="rules" v-model="year" :items="rules.years.toReversed()" aria-label="Tax year" class="w-24" />
      </div>
      <p v-if="rules?.filed" class="text-sm text-muted">{{ year }} has been filed. Filed figures stay as filed, whatever you change here.</p>
      <div v-if="rules" class="flex flex-wrap gap-2">
        <UButton label="Update from text" icon="i-lucide-file-text" color="neutral" variant="outline" :to="{ path: '/rules/update', query: { year } }" />
        <UButton label="Add a relief" icon="i-lucide-plus" color="neutral" variant="outline" :to="{ path: '/rules/new', query: { year } }" />
      </div>
    </div>

    <UAlert v-if="error" color="neutral" variant="subtle" title="These rules cannot be shown" :description="loadProblem(error)" :actions="route.query.year ? [{ label: 'See this year’s rules', size: 'md', to: '/rules', color: 'neutral', variant: 'outline' }] : []" />

    <RuleReading v-if="reading !== null" />

    <section v-if="drafts?.length" class="panel">
      <h2 class="font-medium text-highlighted">Waiting for you to check</h2>
      <ul class="divide-y divide-default">
        <li v-for="d in drafts" :key="d.id">
          <NuxtLink :to="`/rules/drafts/${d.id}`" class="value-row with-action min-h-14 py-2">
            <span class="col-span-2 min-w-0"><span class="block text-highlighted wrap-anywhere">{{ d.title }}</span><span class="block text-sm text-muted">{{ d.year }}, {{ d.superseded ? 'out of date' : foundIn(d.proposals.length).toLowerCase() }}</span></span>
            <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
          </NuxtLink>
        </li>
      </ul>
    </section>

    <template v-if="rules">
      <section v-if="conflicts.length" class="notice">
        <h2 class="font-medium text-highlighted">Relio updated {{ conflicts.length === 1 ? 'a rule' : 'rules' }} you changed</h2>
        <p class="mt-1 text-sm text-muted">Yours is still in use. Choose which to keep.</p>
        <ul class="mt-2 divide-y divide-default">
          <li v-for="row in conflicts" :key="row.target">
            <NuxtLink :to="linkTo(row)" class="flex min-h-12 items-center justify-between gap-3 py-2">
              <span class="min-w-0 wrap-anywhere">{{ row.name }}</span><UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
            </NuxtLink>
          </li>
        </ul>
      </section>

      <section v-if="rules.notUsed.length" class="notice">
        <h2 class="font-medium text-highlighted">Changes that no longer work</h2>
        <p class="mt-1 text-sm text-muted">Relio’s rules have moved on, so these are not used.</p>
        <ul class="mt-2 divide-y divide-default">
          <li v-for="n in rules.notUsed" :key="n.id" class="flex items-center justify-between gap-3 py-2">
            <div class="min-w-0 wrap-anywhere"><p>{{ n.name }}</p><p class="text-sm text-muted">{{ n.reason }}</p></div>
            <UButton label="Remove" :aria-label="`Remove the change to ${n.name}`" color="neutral" variant="ghost" :disabled="busy" @click="act(() => send(`/api/rules/edits/${n.id}`, 'DELETE'), 'Removed')" />
          </li>
        </ul>
      </section>

      <section v-for="group in groups" :key="group.title" class="panel py-2">
        <table class="w-full table-fixed text-left">
          <thead>
            <tr class="border-b border-default">
              <th scope="col" class="py-3 text-lg font-semibold text-highlighted">{{ group.title }}</th>
              <th scope="col" class="w-2/5 pr-8 text-right text-sm font-medium text-muted sm:w-1/3">Limit or rate</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-default">
            <tr v-for="row in group.rows" :key="row.target" class="relative hover:bg-elevated focus-within:bg-elevated">
              <th scope="row" class="py-1 pr-2 font-normal" :style="{ paddingLeft: row.depth + 'rem' }">
                <NuxtLink :to="linkTo(row)" class="block min-h-11 content-center wrap-anywhere after:absolute after:inset-0" :class="row.depth || row.off ? 'text-default' : 'row-title'">
                  {{ row.name }}
                  <span v-if="noteOf(row)" class="block text-sm font-medium text-warning">{{ noteOf(row) }}</span>
                </NuxtLink>
              </th>
              <td class="py-2">
                <div class="value-row with-action">
                  <div class="col-span-2 text-right text-sm tabular-nums" :class="{ 'text-muted': row.off }">
                    <span v-if="row.restricted && row.limit" class="block text-sm text-muted">Restricted to</span>
                    <span v-if="row.limit" class="font-medium">{{ keepAmounts(row.limit) }}</span>
                  </div>
                  <UIcon name="i-lucide-chevron-right" class="row-end" />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </section>
    </template>

    <RuleNews />
  </div>
</template>
