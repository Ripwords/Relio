<script setup lang="ts">
import type { YearView } from '~~/server/services/year'
import type { ClaimSet } from '~~/shared/claim-list'

/** The lines of one relief, on the grid of the list they are in: a claim, equal bills folded into one line, or an issuer's bills under its name. */
const { sets, view } = defineProps<{ sets: ClaimSet[], view: YearView }>()
const byId = computed(() => new Map(view.claims.map(c => [c.id, c])))
const open = ref<string[]>([])
const keyOf = (set: ClaimSet): string => set.rows[0]?.id ?? ''
const toggle = (key: string): void => { open.value = open.value.includes(key) ? open.value.filter(k => k !== key) : [...open.value, key] }
/** What the bills of a line share, said once on it. */
function shared(set: ClaimSet): string {
  const first = set.rows[0]
  const without = set.rows.filter(c => c.noDocument).length
  const state = first?.notCounted ?? (without === set.rows.length ? 'No document' : without ? `${without} with no document` : null)
  return [set.repeat ? first?.who : null, state].filter(Boolean).join(' · ')
}
</script>

<template>
  <template v-for="set in sets" :key="keyOf(set)">
    <template v-if="set.repeat || set.bills">
      <div class="suggestion-row">
        <button type="button" class="suggestion-text group" :aria-expanded="open.includes(keyOf(set))" @click="toggle(keyOf(set))">
          <span class="min-w-0 text-highlighted group-hover:text-primary">{{ set.issuer }}</span>
          <span class="money">{{ rm(set.totalSen) }}</span>
          <UIcon name="i-lucide-chevron-down" class="mt-0.5 size-5 justify-self-center text-muted" :class="{ 'rotate-180': open.includes(keyOf(set)) }" />
          <span class="more text-sm text-muted">
            <span class="font-medium text-default">{{ set.repeat ? `${set.rows.length} × ${rm(set.repeat.amountSen)}` : plural(set.rows.length, 'bill') }}</span><template v-if="shared(set)"> · <span :class="{ 'text-warning': set.rows[0]?.notCounted && set.rows[0].notCounted !== NEEDS_ANSWER }">{{ shared(set) }}</span></template>
          </span>
        </button>
      </div>
      <template v-if="open.includes(keyOf(set))">
        <template v-for="(row, index) in set.rows" :key="row.id">
          <ClaimLine v-if="byId.get(row.id)" :claim="byId.get(row.id)!" :view="view" :label="billLabel(row.date, index)" :in-repeat="!!set.repeat" />
        </template>
      </template>
    </template>
    <template v-for="row in set.repeat || set.bills ? [] : set.rows" :key="row.id">
      <ClaimLine v-if="byId.get(row.id)" :claim="byId.get(row.id)!" :view="view" />
    </template>
  </template>
</template>
