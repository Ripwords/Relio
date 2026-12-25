<script setup lang="ts">
useHead({ title: 'Year · Relio' })
const scope = await useScope()
const { view } = await useYear(scope)
if (!scope.person.value) await navigateTo('/')

const reliefs = computed(() => view.value?.possible.reliefs ?? [])
const inUse = computed(() => reliefs.value.filter(r => r.allowedSen > 0))
const available = computed(() => reliefs.value.filter(r => r.allowedSen === 0 && !r.automatic && r.status !== 'notEligible'))
const closed = computed(() => reliefs.value.filter(r => r.status === 'notEligible'))
const expected = computed(() => (view.value?.claims ?? []).filter(c => !c.documentIds.length))
const editing = ref<string | null>(null)
const source = computed(() => view.value?.sources.find(s => s.id === editing.value))
const nameOf = (id: string): string => scope.people.value.find(p => p.id === id)?.name ?? 'your spouse'
const childName = (id: string): string => view.value?.children.find(c => c.id === id)?.name ?? 'your child'
const basis = { ea: 'From the EA form', entered: 'Entered by you', estimate: 'Estimated from pay', unknown: 'No amount yet' } as const
const following = computed(() => (scope.person.value?.years ?? []).includes(scope.year.value + 1) ? scope.year.value + 1 : null)

const household = computed(() => {
  const h = view.value?.household
  if (!h) return null
  const lines: string[] = []
  if (h.best.kind === 'joint' && h.savingSen > 0) lines.push(`Filing together saves ${rmAbout(h.savingSen)} compared with filing separately.`)
  for (const m of h.moveChildren) lines.push(`Let ${nameOf(m.to)} claim ${childName(m.childId)}.`)
  for (const b of h.betterClaimedBy) lines.push(`${b.name} saves more on ${nameOf(b.personId)}’s return.`)
  for (const code of h.claimedByBoth) lines.push(`You have both claimed ${reliefs.value.flatMap(r => [r, ...r.children]).find(r => r.code === code)?.name ?? 'the same relief'}. Only one of you can.`)
  return { lines, h }
})
</script>

<template>
  <div v-if="view" class="space-y-10">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-semibold text-highlighted">Tax year {{ view.year }}</h1>
      <ScopeBar :scope="scope" />
    </div>

    <section>
      <h2 class="font-medium text-highlighted">Reliefs</h2>
      <div v-if="inUse.length" class="divide-y divide-default"><ReliefLine v-for="relief in inUse" :key="relief.code" :relief="relief" /></div>
      <UCollapsible v-if="available.length" class="border-t border-default">
        <button type="button" class="group flex min-h-12 w-full items-center justify-between text-left">Not used yet<UIcon name="i-lucide-chevron-down" class="size-5 text-dimmed group-data-[state=open]:rotate-180" /></button>
        <template #content>
          <ul class="divide-y divide-default">
            <li v-for="relief in available" :key="relief.code" class="py-3">
              <div class="flex items-baseline justify-between gap-4"><span class="min-w-0">{{ relief.name }}</span><span v-if="relief.capSen" class="shrink-0 text-sm tabular-nums">up to {{ rm(relief.capSen) }}</span></div>
              <p v-if="relief.couldSaveSen > 0" class="mt-1 text-sm text-muted">Worth up to {{ rmAbout(relief.couldSaveSen) }} in tax</p>
            </li>
          </ul>
        </template>
      </UCollapsible>
      <UCollapsible v-if="closed.length" class="border-t border-default">
        <button type="button" class="group flex min-h-12 w-full items-center justify-between text-left">Not for you this year<UIcon name="i-lucide-chevron-down" class="size-5 text-dimmed group-data-[state=open]:rotate-180" /></button>
        <template #content><ul class="space-y-2 pb-3 text-sm text-muted"><li v-for="relief in closed" :key="relief.code">{{ relief.name }}</li></ul></template>
      </UCollapsible>
    </section>

    <section v-if="household && household.lines.length">
      <h2 class="font-medium text-highlighted">With {{ household.h.spouseName }}</h2>
      <ul class="mt-2 space-y-2 text-sm"><li v-for="line in household.lines" :key="line">{{ line }}</li></ul>
    </section>

    <section v-if="view.claims.length">
      <h2 class="font-medium text-highlighted">Claims</h2>
      <div class="divide-y divide-default"><ClaimLine v-for="claim in view.claims" :key="claim.id" :claim="claim" :view="view" /></div>
    </section>

    <section v-if="expected.length">
      <h2 class="font-medium text-highlighted">Documents to find</h2>
      <ul class="divide-y divide-default">
        <li v-for="claim in expected" :key="claim.id" class="py-3">
          <span class="block">{{ claim.name }}</span>
          <span class="block text-sm text-muted">{{ claim.expects.map(k => documentLabels[k]).join(', ') }}</span>
        </li>
      </ul>
    </section>

    <section v-if="view.sources.length">
      <h2 class="font-medium text-highlighted">Income</h2>
      <ul class="divide-y divide-default">
        <li v-for="s in view.sources" :key="s.id">
          <button type="button" class="flex min-h-14 w-full items-center justify-between gap-4 py-2 text-left" @click="editing = s.id">
            <span class="min-w-0"><span class="block text-highlighted">{{ s.name }}</span><span class="block text-sm text-muted">{{ basis[s.basis] }}</span></span>
            <span v-if="s.basis !== 'unknown'" class="shrink-0 tabular-nums">{{ rm(s.sen) }}</span>
          </button>
        </li>
      </ul>
    </section>

    <section id="details" class="scroll-mt-6">
      <h2 class="font-medium text-highlighted">Your details for {{ view.year }}</h2>
      <DetailsList :view="view" :people="scope.people.value" />
    </section>

    <section v-if="view.sources.length" id="file" class="scroll-mt-6">
      <h2 class="font-medium text-highlighted">Figures to file</h2>
      <FilingSection :key="view.year" :view="view" :today="scope.today.value" />
    </section>

    <div class="space-y-4">
      <UButton v-if="following" :label="`See ${following}`" trailing-icon="i-lucide-arrow-right" color="neutral" variant="link" class="px-0" @click="scope.year.value = following" />
      <UCollapsible>
        <button type="button" class="group flex min-h-11 items-center gap-2 text-sm text-muted">Technical details<UIcon name="i-lucide-chevron-down" class="size-4 group-data-[state=open]:rotate-180" /></button>
        <template #content><p class="text-sm text-muted">Tax rules for {{ view.year }}, revision {{ view.rules.revision }}, last checked {{ day(view.rules.checkedOn) }}.</p></template>
      </UCollapsible>
    </div>
    <UModal :open="!!source" :title="source?.name" :description="`Figures for ${view.year}`" @update:open="(o: boolean) => { if (!o) editing = null }">
      <template #body><SourceForm v-if="source" :source="source" :year="view.year" @done="editing = null" /></template>
    </UModal>
  </div>
</template>
