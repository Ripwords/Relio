<script setup lang="ts">
import { FetchError } from 'ofetch'
import type { DraftPreview } from '~~/shared/rules'

useHead({ title: 'Check changes · Relio' })
const route = useRoute()
const scope = await useScope()
if (!scope.person.value) await navigateTo('/')
const { data: drafts } = await useFetch('/api/rules/drafts', { key: 'rule-drafts' })
const draft = computed(() => drafts.value?.find(d => d.id === route.params.id) ?? null)
const { act, busy } = useAct()
const confirm = useConfirm()
const request = useRequestFetch()

/** A change that ends a relief, or moves one everybody gets, starts unticked: nobody should approve it by leaving things as they are. */
const leftOut = ref<string[]>((draft.value?.proposals ?? []).filter(p => p.ownTick).map(p => p.target))
const chosen = computed(() => (draft.value?.proposals ?? []).map(p => p.target).filter(t => !leftOut.value.includes(t)))
const include = (target: string, on: boolean | 'indeterminate'): void => {
  leftOut.value = on === true ? leftOut.value.filter(t => t !== target) : [...leftOut.value, target]
}
const url = `/api/rules/drafts/${String(route.params.id)}`

/** Used or removed, so there is nothing left to work out while this page closes. */
const finished = ref(false)

const isChanged = (error: unknown): boolean => error instanceof FetchError && error.statusCode === 409

/** What the ticked changes would do together. `changed`: the rules moved, so it has to be looked at again. */
const effectKey = `rule-draft-effect-${String(route.params.id)}`
const { data: effect, status } = await useAsyncData(effectKey, async () => {
  if (finished.value || !chosen.value.length) return null
  try { return { preview: await request<DraftPreview>(`${url}/preview`, { method: 'POST', body: { targets: chosen.value } }), problem: null, changed: false } }
  catch (error) { return { preview: null, problem: problemOf(error), changed: isChanged(error) } }
}, { watch: [chosen] })

/** Why the approval was refused: the rules are no longer the ones this preview was worked out on. */
const moved = ref<string | null>(null)
watch(chosen, () => { moved.value = null })

/** Approves exactly what the preview showed. The server refuses when anything moved since. */
const use = () => act(async () => {
  await send(`${url}/approve`, 'POST', { targets: chosen.value, version: effect.value?.preview?.version })
  finished.value = true
  await navigateTo(`/rules?year=${draft.value?.year}`)
}, 'Your rules are updated', (error) => {
  if (!isChanged(error)) return undefined
  moved.value = problemOf(error)
  return null
})
async function reviewAgain(): Promise<void> {
  moved.value = null
  await refreshNuxtData(['rule-drafts', effectKey])
}
async function remove(): Promise<void> {
  if (!await confirm('Remove this?', 'The tax rules stay as they are.', 'Remove')) return
  await act(async () => {
    await send(url, 'DELETE')
    finished.value = true
    await navigateTo(`/rules?year=${draft.value?.year}`)
  }, 'Removed')
}
</script>

<template>
  <div class="page-stack">
    <template v-if="draft">
      <div>
        <BackToRules :year="draft.year" />
        <h1 class="text-xl font-semibold text-highlighted">{{ draft.superseded ? 'These changes are out of date' : draft.proposals.length ? `Changes for ${draft.year}` : 'No changes to use' }}</h1>
        <p class="mt-1 text-sm text-muted wrap-anywhere">
          Found in <a v-if="draft.url" :href="draft.url" target="_blank" rel="noopener noreferrer" class="underline">{{ draft.title }}</a><template v-else>{{ draft.title }}</template>
        </p>
      </div>

      <p v-if="draft.superseded" class="notice">LHDN’s list has changed since this was drafted, so it cannot be used. Draft the change again from the newest notice in News.</p>
      <p v-else-if="!draft.proposals.length" class="notice">{{ draft.refused.length ? 'None of the changes could be confirmed.' : `Nothing in it changes the rules for ${draft.year}.` }}</p>
      <ul v-else class="panel divide-y divide-default">
        <li v-for="p in draft.proposals" :key="p.target" class="flex gap-3 py-3">
          <UCheckbox v-if="draft.proposals.length > 1 || p.ownTick" :model-value="!leftOut.includes(p.target)" :aria-label="`Use the change to ${p.name}`" class="mt-0.5" @update:model-value="on => include(p.target, on)" />
          <div class="min-w-0 space-y-1 wrap-anywhere">
            <p class="font-medium text-highlighted">{{ p.name }}</p>
            <p v-for="line in p.lines" :key="line">{{ keepAmounts(line) }}</p>
            <p v-if="p.ownTick" class="text-sm text-muted">{{ p.action === 'off' ? 'This ends a relief, so it is only used if you tick it.' : 'Everyone gets this relief without claiming, so it is only used if you tick it.' }}</p>
            <blockquote v-for="q in p.quotes" :key="q" class="mt-2 border-l-2 border-default pl-3 text-sm text-muted">{{ q }}</blockquote>
          </div>
        </li>
      </ul>

      <section v-if="draft.refused.length">
        <h2 class="font-medium text-highlighted">Not used</h2>
        <ul class="divide-y divide-default">
          <li v-for="(r, i) in draft.refused" :key="i" class="py-3 wrap-anywhere"><p>{{ r.name }}</p><p class="text-sm text-muted">{{ r.reason }}</p></li>
        </ul>
      </section>

      <section v-if="draft.proposals.length" class="notice" aria-live="polite" :aria-busy="status === 'pending'">
        <p v-if="!chosen.length" class="text-muted">Tick at least one change to use.</p>
        <div v-else-if="moved || effect?.problem" class="flex flex-wrap items-center gap-x-3 gap-y-2" role="alert">
          <p class="min-w-0 text-error">{{ moved ?? effect?.problem }}</p>
          <UButton v-if="moved || effect?.changed" label="Review again" icon="i-lucide-refresh-cw" color="neutral" variant="outline" :loading="status === 'pending'" @click="reviewAgain" />
        </div>
        <RuleEffect v-else-if="effect?.preview" :preview="effect.preview" :year="draft.year" />
      </section>

      <div class="flex flex-wrap justify-between gap-2">
        <UButton label="Remove" icon="i-lucide-trash-2" color="neutral" variant="ghost" @click="remove" />
        <UButton v-if="draft.superseded" label="Go to News" :to="`/rules?year=${draft.year}#news`" />
        <UButton v-else-if="draft.proposals.length" label="Use these changes" :loading="busy" :disabled="!effect?.preview || moved !== null || status === 'pending'" @click="use" />
      </div>
    </template>
    <div v-else>
      <UButton label="Tax rules" icon="i-lucide-arrow-left" color="neutral" variant="link" class="mb-2 px-0" to="/rules" />
      <h1 class="text-xl font-semibold text-highlighted">Nothing to check here</h1>
      <p class="mt-1 text-muted">These changes were used or removed.</p>
    </div>
  </div>
</template>
