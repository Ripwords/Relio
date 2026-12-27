<script setup lang="ts">
import type { YearTax } from '~~/server/services/year'
import { saysSomething } from '~~/shared/statements'
import { yearBars } from '~~/shared/year-summary'

useHead({ title: 'Year · Relio' })
const scope = await useScope()
const { view } = await useYear(scope)
await useProof(scope)
if (!scope.person.value) await navigateTo('/')

/** Several years are worked out for this, so it is asked for after the page is up, and only here. */
const { data: byYear, status: historyStatus } = useLazyAsyncData('tax-by-year', async () => scope.person.value ? $fetch<YearTax[]>('/api/tax-by-year', { query: { person: scope.person.value.id } }) : [], { server: false, watch: [() => scope.person.value?.id] })
const bars = computed(() => yearBars(byYear.value ?? []))

/** Premium statements with a question, a line that does not count, or a choice. One that only made claims has nothing to add to them. */
const statements = computed(() => (view.value?.statements ?? []).filter(saysSomething))
/** Lines waiting for a child: asked for once here when there is more than one, not at every statement. */
const needChild = computed(() => statements.value.flatMap(s => s.lines).filter(l => l.state === 'notCounted' && l.action === 'addChild').length)
const reliefs = computed(() => view.value?.possible.reliefs ?? [])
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
    else lines.unshift('To see if filing together would save tax, answer the questions about your spouse in your details.')
  }
  return { lines, h }
})
</script>

<template>
  <div v-if="view" class="page-stack">
    <div class="page-head">
      <h1 class="text-xl font-semibold text-highlighted">Tax year {{ view.year }}</h1>
      <ScopeBar :scope="scope" />
    </div>

    <YearSummary :view="view" :today="scope.today.value" />
    <div class="panel divide-y divide-default py-1">
      <FoldSection id="details" :title="`Your details for ${view.year}`" hint="What the estimate assumes about you">
        <DetailsList :view="view" :people="scope.people.value" />
      </FoldSection>
      <FoldSection v-if="view.sources.length" id="file" title="Figures to file" :hint="view.filed ? `Filed on ${day(view.filed.filedOn)}` : view.formOpen ? 'Form BE or Form B, not decided yet' : `Form ${view.form}, due ${day(view.due)}`">
        <FilingSection :key="view.year" :view="view" :today="scope.today.value" @filing="stay" />
      </FoldSection>
      <FoldSection title="Technical details">
        <p class="text-sm text-muted">Tax rules for {{ view.year }}, revision {{ view.rules.revision }}, last checked {{ day(view.rules.checkedOn) }}.</p>
      </FoldSection>
    </div>

    <FoldSection class="panel py-2" title="Reliefs" :hint="plural(inUse.length, 'relief') + ' in use'" :initially-open="inUse.length < 5">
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
    </FoldSection>

    <section class="panel" v-if="household && household.lines.length">
      <h2 class="font-medium text-highlighted">With {{ household.h.spouseName }}</h2>
      <ul class="mt-2 space-y-2 text-sm"><li v-for="line in household.lines" :key="line">{{ line }}</li></ul>
    </section>

    <SuggestedClaims :view="view" />

    <section v-if="statements.length" class="panel" aria-label="Insurance statements">
      <h2 class="font-medium text-highlighted">Insurance statements</h2>
      <p class="text-sm text-muted">What does not count from each, why, and what to do about it.</p>
      <div v-if="needChild > 1" class="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-default p-4 text-sm">
        <p class="min-w-0 grow basis-56 text-default">{{ needChild }} education premiums need your child as the beneficiary. Add your child and they become suggestions.</p>
        <UButton to="/settings#people" label="Add your child" trailing-icon="i-lucide-arrow-right" color="neutral" variant="outline" />
      </div>
      <div class="mt-2 divide-y divide-default">
        <StatementLines v-for="statement in statements" :key="statement.documentId" :statement="statement" named :child-asked-above="needChild > 1" class="py-3" />
      </div>
    </section>

    <ClaimsList :view="view" />

    <!-- Without income, the summary at the top is the one place that asks for it. -->
    <section v-if="view.sources.length" class="panel">
      <div class="flex items-center justify-between gap-4">
        <h2 class="font-medium text-highlighted">Income</h2>
        <UButton to="/income" label="Add or change" color="neutral" variant="outline" />
      </div>
      <IncomeLinks :view="view" show-basis />
    </section>

    <USkeleton v-if="['idle', 'pending'].includes(historyStatus) && !bars.length" class="h-36 w-full" aria-label="Loading tax history" />
    <YearBars v-else-if="bars.length" v-model="scope.year.value" :bars="bars" />
    <UButton v-if="following" :label="`See ${following}`" trailing-icon="i-lucide-arrow-right" color="neutral" variant="link" class="px-0" @click="scope.year.value = following" />
  </div>
</template>
