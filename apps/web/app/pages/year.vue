<script setup lang="ts">
import type { Kept } from '~~/server/services/claims'
import type { YearTax } from '~~/server/services/year'
import { yearBars } from '~~/shared/year-summary'

useHead({ title: 'Year · Relio' })
const scope = await useScope()
const { view } = await useYear(scope)
if (!scope.person.value) await navigateTo('/')

/** Several years are worked out for this, so it is asked for after the page is up, and only here. */
const { data: byYear } = useLazyAsyncData('tax-by-year', async () => scope.person.value ? $fetch<YearTax[]>('/api/tax-by-year', { query: { person: scope.person.value.id } }) : [], { server: false, watch: [() => scope.person.value?.id] })
const bars = computed(() => yearBars(byYear.value ?? []))

const reliefs = computed(() => view.value?.possible.reliefs ?? [])
/** What counts. What is only suggested has its own list above, to tick and confirm. */
const confirmedClaims = computed(() => view.value?.claims.filter(c => c.status === 'confirmed') ?? [])
/** Claims answered “Me” before this year had a spouse or a first child. Said once here, and never on Home. */
const couldBe = computed(() => view.value?.couldBeFor ?? null)
const checking = ref(false)
const listedClaims = computed(() => checking.value && couldBe.value ? confirmedClaims.value.filter(c => couldBe.value?.claimIds.includes(c.id)) : confirmedClaims.value)
const { act, busy } = useAct()
const toast = useToast()
/** Dismiss changes no claim, but the line is the only place that says which claims to look at, so it can be taken back. */
async function keepAsIs(): Promise<void> {
  if (!view.value) return
  const { person, year } = view.value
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
const inUse = computed(() => reliefs.value.filter(r => r.allowedSen > 0))
const available = computed(() => reliefs.value.filter(r => r.allowedSen === 0 && !r.automatic && r.status !== 'notEligible'))
const closed = computed(() => reliefs.value.filter(r => r.status === 'notEligible' && !view.value?.off.includes(r.code)))
const nameOf = (id: string): string => scope.people.value.find(p => p.id === id)?.name ?? 'your spouse'
const childName = (id: string): string => view.value?.children.find(c => c.id === id)?.name ?? 'your child'
/** Relio opens on the new year once this one is filed. The page someone filed from should not change under them. */
const stay = (): void => { if (view.value) scope.year.value = view.value.year }
const following = computed(() => (scope.person.value?.years ?? []).includes(scope.year.value + 1) ? scope.year.value + 1 : null)

const household = computed(() => {
  const h = view.value?.household
  // Advice is no use once the return is in, unless it needs correcting.
  if (!h || (view.value?.filed && !view.value.filed.changed)) return null
  const lines: string[] = []
  if (h.best.kind === 'joint' && h.savingSen > 0) lines.push(`Filing together on ${nameOf(h.best.under)}’s return saves ${rmAbout(h.savingSen)} compared with filing separately.`)
  for (const m of h.moveChildren) lines.push(`Let ${nameOf(m.to)} claim ${childName(m.childId)}.`)
  if (h.best.kind === 'separate') for (const b of h.betterClaimedBy) lines.push(`${b.name} would save ${rmAbout(b.savingSen)} more if ${nameOf(b.personId)} pays for it and claims it.`)
  for (const code of h.claimedByBoth) lines.push(`You have both claimed ${reliefs.value.flatMap(r => [r, ...r.children]).find(r => r.code === code)?.name ?? 'the same relief'}. Only one of you can.`)
  // Said even when nothing changes, because adding a spouse promises a comparison.
  if (h.best.kind === 'separate' && view.value?.person.facts.spouseHasIncome !== null) {
    const extraSen = h.jointSen - h.separateSen
    if (h.jointAvailable) lines.unshift(extraSen >= 100 ? `File separately. Filing together would cost about ${rmAbout(extraSen)} more.` : 'File separately. Filing together would not save anything.')
    else if (h.jointAvailable === false) lines.unshift('File separately. You do not meet the conditions for filing together this year.')
    else lines.unshift('To see if filing together would save tax, answer the questions about your spouse in your details below.')
  }
  return { lines, h }
})
</script>

<template>
  <div v-if="view" class="space-y-10">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-semibold text-highlighted">Tax year {{ view.year }}</h1>
      <ScopeBar :scope="scope" />
    </div>

    <YearSummary :view="view" :today="scope.today.value" />
    <YearBars v-if="bars.length" v-model="scope.year.value" :bars="bars" />

    <section>
      <h2 class="font-medium text-highlighted">Reliefs</h2>
      <div v-if="inUse.length" class="divide-y divide-default"><ReliefLine v-for="relief in inUse" :key="relief.code" :relief="relief" :ended="scope.today.value > `${view.year}-12-31` ? view.year : undefined" /></div>
      <div class="divide-y divide-default border-t border-default">
        <FoldSection v-if="available.length" :title="scope.today.value > `${view.year}-12-31` ? 'Not used' : 'Not used yet'" :hint="plural(available.length, 'relief')">
          <ul class="divide-y divide-default">
            <li v-for="relief in available" :key="relief.code" class="py-3">
              <div class="flex items-baseline justify-between gap-4"><span class="min-w-0">{{ relief.name }}</span><span v-if="relief.capSen" class="shrink-0 text-sm tabular-nums">up to {{ rm(relief.capSen) }}</span></div>
              <p v-if="relief.couldSaveSen > 0" class="mt-1 text-sm text-muted">Worth up to {{ rmAbout(relief.couldSaveSen) }} in tax</p>
            </li>
          </ul>
        </FoldSection>
        <FoldSection v-if="closed.length" title="Not for you this year">
          <ul class="space-y-2 text-sm text-muted"><li v-for="relief in closed" :key="relief.code">{{ relief.name }}</li></ul>
        </FoldSection>
      </div>
    </section>

    <section v-if="household && household.lines.length">
      <h2 class="font-medium text-highlighted">With {{ household.h.spouseName }}</h2>
      <ul class="mt-2 space-y-2 text-sm"><li v-for="line in household.lines" :key="line">{{ line }}</li></ul>
    </section>

    <SuggestedClaims :view="view" flat />

    <section v-if="confirmedClaims.length">
      <h2 class="font-medium text-highlighted">Claims</h2>
      <div v-if="couldBe" class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-elevated p-3" role="status">
        <p class="min-w-0 grow basis-40 text-sm text-default">{{ couldBeLine(couldBe.claimIds.length, couldBe.who) }}</p>
        <!-- The two stay side by side: on a phone they go under the sentence together. -->
        <div class="flex gap-2">
          <UButton :label="checking ? 'Show all' : 'Check'" color="neutral" variant="outline" @click="checking = !checking" />
          <UButton label="Dismiss" color="neutral" variant="ghost" :loading="busy" @click="keepAsIs" />
        </div>
      </div>
      <div class="divide-y divide-default"><ClaimLine v-for="claim in listedClaims" :key="claim.id" :claim="claim" :view="view" /></div>
    </section>

    <!-- Without income, the summary at the top is the one place that asks for it. -->
    <section v-if="view.sources.length">
      <div class="flex items-center justify-between gap-4">
        <h2 class="font-medium text-highlighted">Income</h2>
        <UButton to="/income" label="Add or change" color="neutral" variant="outline" />
      </div>
      <ul class="divide-y divide-default">
        <li v-for="s in view.sources" :key="s.id">
          <NuxtLink :to="{ path: '/income', hash: `#income-${s.id}` }" class="flex min-h-14 items-center justify-between gap-4 py-2">
            <span class="min-w-0"><span class="block text-highlighted">{{ s.name }}</span><span class="block text-sm text-muted">{{ incomeBasis[s.basis] }}</span></span>
            <span v-if="s.basis !== 'unknown'" class="shrink-0 tabular-nums">{{ rm(s.sen) }}</span>
          </NuxtLink>
        </li>
      </ul>
    </section>

    <div class="divide-y divide-default border-y border-default">
      <FoldSection id="details" :title="`Your details for ${view.year}`" hint="What the estimate assumes about you">
        <DetailsList :view="view" :people="scope.people.value" />
      </FoldSection>
      <FoldSection v-if="view.sources.length" id="file" title="Figures to file" :hint="view.filed ? `Filed on ${day(view.filed.filedOn)}` : `Form ${view.form}, due ${day(view.due)}`">
        <FilingSection :key="view.year" :view="view" :today="scope.today.value" @filing="stay" />
      </FoldSection>
      <FoldSection title="Technical details">
        <p class="text-sm text-muted">Tax rules for {{ view.year }}, revision {{ view.rules.revision }}, last checked {{ day(view.rules.checkedOn) }}.</p>
      </FoldSection>
    </div>
    <UButton v-if="following" :label="`See ${following}`" trailing-icon="i-lucide-arrow-right" color="neutral" variant="link" class="px-0" @click="scope.year.value = following" />
  </div>
</template>
