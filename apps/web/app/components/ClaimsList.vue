<script setup lang="ts">
import type { Kept } from '~~/server/services/claims'
import type { YearView } from '~~/server/services/year'
import { claimCategories, claimShows, claimSorts, matchesClaim, showCounts, whoKey, type ClaimSet, type ClaimShow, type ClaimSort } from '~~/shared/claim-list'

/**
 * The confirmed claims of a year, under the relief each is for: what was claimed against the limit, then the claims, with equal bills folded.
 * What is only suggested has its own list above, to tick and confirm.
 */
const { view } = defineProps<{ view: YearView }>()
const route = useRoute()
const router = useRouter()

const all = computed(() => listedClaims(view))
const byId = computed(() => new Map(view.claims.map(c => [c.id, c])))

/** Filters live in the address, so Back from a document returns to the same list, and a link opens it. */
const one = (key: string): string | null => typeof route.query[key] === 'string' ? route.query[key] : null
const put = (key: string, value: string | null): void => { void router.replace({ query: { ...route.query, [key]: value || undefined }, hash: route.hash }) }
const q = ref(one('q') ?? '')
watch(q, text => put('q', text.trim()))
watch(() => one('q'), text => { if ((text ?? '') !== q.value.trim()) q.value = text ?? '' })
const show = computed<ClaimShow>({ get: () => claimShows.find(s => s === one('show')) ?? 'all', set: value => put('show', value === 'all' ? null : value) })
const sort = computed<ClaimSort>({ get: () => claimSorts.find(s => s === one('sort')) ?? 'amount', set: value => put('sort', value === 'amount' ? null : value) })
const EVERYONE = 'everyone'
const people = computed(() => {
  const names = new Map(all.value.map(c => [whoKey(c), c.who ?? claimantLabels.self]))
  return [...names].map(([value, label]) => ({ value, label }))
})
const who = computed<string>({ get: () => people.value.find(p => p.value === one('who'))?.value ?? EVERYONE, set: value => put('who', value === EVERYONE ? null : value) })

/** Claims answered “Me” before this year had a spouse or a first child. Said once here, and never on Home. */
const couldBe = computed(() => view.couldBeFor)
const checking = ref(false)
watch(couldBe, (now) => { if (!now) checking.value = false })

/** A handful of claims is read at a glance: nothing to search or sort. */
const SEARCH_FROM = 8
const counts = computed(() => showCounts(all.value))
const shows = computed(() => claimShows.filter(s => s === 'all' || counts.value[s] > 0).map(s => ({ value: s, label: `${claimShowLabels[s]} ${counts.value[s]}` })))
const searchable = computed(() => all.value.length >= SEARCH_FROM)
const filter = computed(() => ({
  q: searchable.value ? q.value : '', show: shows.value.some(s => s.value === show.value) ? show.value : 'all',
  who: people.value.length > 1 && who.value !== EVERYONE ? who.value : null,
}))
const filtering = computed(() => !!filter.value.q.trim() || filter.value.show !== 'all' || filter.value.who !== null)
const listed = computed(() => all.value.filter(c => matchesClaim(c, filter.value) && (!checking.value || couldBe.value?.claimIds.includes(c.id))))
const found = computed(() => claimCategories(all.value, listed.value, view.confirmed, searchable.value ? sort.value : 'amount'))
function clear(): void {
  q.value = ''
  checking.value = false
  void router.replace({ query: { ...route.query, q: undefined, show: undefined, who: undefined }, hash: route.hash })
}

/** With many reliefs only the first is open, so the page is one screen of headings. A search or a filter opens whatever it found. */
const FOLD_FROM = 4
const folds = computed(() => found.value.categories.length >= FOLD_FROM && !filtering.value && !checking.value)
const opened = ref<string[] | null>(null)
const openCodes = computed(() => opened.value ?? found.value.categories.slice(0, 1).map(c => c.code))
const isOpen = (code: string): boolean => !folds.value || openCodes.value.includes(code)
const allOpen = computed(() => found.value.categories.every(c => openCodes.value.includes(c.code)))
const toggle = (code: string): void => { opened.value = isOpen(code) ? openCodes.value.filter(c => c !== code) : [...openCodes.value, code] }
const openSets = ref<string[]>([])
const setKey = (set: ClaimSet): string => set.rows[0]?.id ?? ''
const toggleSet = (key: string): void => { openSets.value = openSets.value.includes(key) ? openSets.value.filter(k => k !== key) : [...openSets.value, key] }
/** What equal bills share, said once on their line. */
function setLine(set: ClaimSet): string {
  const first = set.rows[0]
  const state = first?.notCounted ?? (set.rows.every(c => c.noDocument) ? 'No document' : set.rows.some(c => c.noDocument) ? `${set.rows.filter(c => c.noDocument).length} with no document` : null)
  return [set.repeat ? first?.who : null, state].filter(Boolean).join(' · ')
}

const { act, busy } = useAct()
const toast = useToast()
/** Dismiss changes no claim, but the line is the only place that says which claims to look at, so it can be taken back. */
async function keepAsIs(): Promise<void> {
  const { person, year } = view
  let kept: Kept[] = []
  if (!await act(async () => { kept = (await send<{ kept: Kept[] }>('/api/claims/keep-who', 'POST', { personId: person.id, year })).kept })) return
  checking.value = false
  if (!kept.length) return
  const id = `kept-${Date.now()}`
  toast.add({
    id, title: 'Dismissed. Your claims are unchanged.', color: 'neutral', icon: 'i-lucide-check', duration: 15_000,
    actions: [{ label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const, onClick: () => { toast.remove(id); void act(() => send('/api/claims/keep-who-undo', 'POST', { personId: person.id, kept })) } }],
  })
}
</script>

<template>
  <section v-if="all.length" aria-labelledby="year-claims">
    <div class="flex flex-wrap items-baseline justify-between gap-x-4">
      <h2 id="year-claims" class="font-medium text-highlighted">Claims</h2>
      <p class="text-sm text-muted" role="status">{{ claimsLine(found.summary) }}</p>
    </div>
    <div v-if="couldBe" class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-elevated p-3" role="status">
      <p class="min-w-0 grow basis-40 text-sm text-default">{{ couldBeLine(couldBe.claimIds.length, couldBe.who) }}</p>
      <!-- The two stay side by side: on a phone they go under the sentence together. -->
      <div class="flex gap-2">
        <UButton :label="checking ? 'Show all' : 'Check'" color="neutral" variant="outline" @click="checking = !checking" />
        <UButton label="Dismiss" color="neutral" variant="ghost" :loading="busy" @click="keepAsIs" />
      </div>
    </div>

    <div v-if="searchable || shows.length > 1 || people.length > 1" class="mt-3 flex flex-wrap items-center gap-2">
      <UInput v-if="searchable" v-model="q" type="search" icon="i-lucide-search" placeholder="Issuer, relief or amount" aria-label="Search claims" class="min-w-40 grow basis-52" />
      <USelect v-if="people.length > 1" v-model="who" :items="[{ value: EVERYONE, label: 'For everyone' }, ...people]" aria-label="Who it was for" class="min-w-32" />
      <USelect v-if="searchable" v-model="sort" :items="claimSorts.map(value => ({ value, label: claimSortLabels[value] }))" aria-label="Order" class="min-w-36" />
      <div v-if="shows.length > 1" class="flex basis-full flex-wrap gap-1" role="group" aria-label="Which claims to list">
        <UButton
          v-for="s in shows" :key="s.value" :label="s.label" color="neutral" :variant="filter.show === s.value ? 'soft' : 'ghost'"
          :aria-pressed="filter.show === s.value" :class="filter.show === s.value ? 'text-highlighted' : 'text-muted'" @click="show = s.value"
        />
      </div>
    </div>

    <div v-if="!listed.length" class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-default py-4">
      <p class="min-w-0 grow">No claim matches.</p>
      <UButton label="Clear filters" color="neutral" variant="outline" @click="clear" />
    </div>
    <template v-else>
      <ul class="suggestion-list single mt-1 divide-y divide-default">
        <li v-for="group in found.categories" :key="group.code" class="col-span-full grid grid-cols-subgrid">
          <component
            :is="folds ? 'button' : 'div'" :type="folds ? 'button' : undefined" :aria-expanded="folds ? isOpen(group.code) : undefined"
            class="group col-span-full grid grid-cols-subgrid items-start py-3 text-left focus-visible:outline-2 focus-visible:outline-primary" @click="folds && toggle(group.code)"
          >
            <span class="col-start-1 col-end-4 flex flex-wrap items-baseline justify-between gap-x-3">
              <h3 class="min-w-0 font-medium text-highlighted" :class="{ 'group-hover:text-primary': folds }">{{ group.name }} <span class="font-normal text-muted">· {{ group.count === group.of ? group.count : `${group.count} of ${group.of}` }}</span></h3>
              <span class="money ml-auto text-default">{{ rm(group.claimedSen) }}<span v-if="group.capSen !== null" class="text-muted"> / {{ rm(group.capSen) }}</span></span>
            </span>
            <UIcon v-if="folds" name="i-lucide-chevron-down" class="col-start-4 mt-0.5 size-5 justify-self-center text-muted" :class="{ 'rotate-180': isOpen(group.code) }" />
            <UsedBar v-if="group.capSen !== null" :share="group.countedSen / group.capSen * 100" class="col-start-1 col-end-4 mt-2" />
            <span v-if="leftOutLine(group)" class="col-start-1 col-end-4 mt-1.5 text-sm text-muted">{{ leftOutLine(group) }}</span>
          </component>
          <div v-if="isOpen(group.code)" class="col-span-full grid grid-cols-subgrid divide-y divide-default border-t border-default">
            <template v-for="set in group.sets" :key="setKey(set)">
              <template v-if="set.repeat || set.bills">
                <div class="suggestion-row">
                  <button type="button" class="suggestion-text group" :aria-expanded="openSets.includes(setKey(set))" @click="toggleSet(setKey(set))">
                    <span class="min-w-0 text-highlighted group-hover:text-primary">{{ set.issuer }}</span>
                    <span class="money">{{ rm(set.totalSen) }}</span>
                    <UIcon name="i-lucide-chevron-down" class="mt-0.5 size-5 justify-self-center text-muted" :class="{ 'rotate-180': openSets.includes(setKey(set)) }" />
                    <span class="more text-sm text-muted">
                      <span class="font-medium text-default">{{ set.repeat ? `${set.rows.length} × ${rm(set.repeat.amountSen)}` : plural(set.rows.length, 'bill') }}</span><template v-if="setLine(set)"> · <span :class="{ 'text-warning': set.rows[0]?.notCounted && set.rows[0].notCounted !== NEEDS_ANSWER }">{{ setLine(set) }}</span></template>
                    </span>
                  </button>
                </div>
                <template v-if="openSets.includes(setKey(set))">
                  <template v-for="(row, index) in set.rows" :key="row.id">
                    <ClaimLine v-if="byId.get(row.id)" :claim="byId.get(row.id)!" :view="view" :label="billLabel(row.date, index)" :in-repeat="!!set.repeat" />
                  </template>
                </template>
              </template>
              <template v-for="row in set.repeat || set.bills ? [] : set.rows" :key="row.id">
                <ClaimLine v-if="byId.get(row.id)" :claim="byId.get(row.id)!" :view="view" />
              </template>
            </template>
          </div>
        </li>
      </ul>
      <UButton v-if="folds" :label="allOpen ? 'Collapse all' : 'Expand all'" color="neutral" variant="link" class="px-0" @click="opened = allOpen ? [] : found.categories.map(c => c.code)" />
    </template>
  </section>
  <section v-else-if="!view.suggestions.length && !view.filed" aria-labelledby="year-claims">
    <h2 id="year-claims" class="font-medium text-highlighted">Claims</h2>
    <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
      <p class="min-w-0 grow basis-40 text-muted">Nothing claimed for {{ view.year }} yet. A receipt for a relief lowers your tax.</p>
      <UButton :to="{ path: '/add', query: { change: 'claim' } }" label="Add a claim" color="neutral" variant="outline" />
    </div>
  </section>
</template>
