<script setup lang="ts">
import type { RulePreview } from '~~/shared/rules'

useHead({ title: 'Check changes · Relio' })
const route = useRoute()
const scope = await useScope()
if (!scope.person.value) await navigateTo('/')
const { data: drafts } = await useFetch('/api/rules/drafts', { key: 'rule-drafts' })
const draft = computed(() => drafts.value?.find(d => d.id === route.params.id) ?? null)
const { act, busy } = useAct()
const confirm = useConfirm()
const request = useRequestFetch()

const leftOut = ref<string[]>([])
const chosen = computed(() => (draft.value?.proposals ?? []).map(p => p.target).filter(t => !leftOut.value.includes(t)))
const include = (target: string, on: boolean | 'indeterminate'): void => {
  leftOut.value = on === true ? leftOut.value.filter(t => t !== target) : [...leftOut.value, target]
}
const url = `/api/rules/drafts/${String(route.params.id)}`

/** Used or removed, so there is nothing left to work out while this page closes. */
const finished = ref(false)

/** What the ticked changes would do together. */
const { data: effect, status } = await useAsyncData(`rule-draft-effect-${String(route.params.id)}`, async () => {
  if (finished.value || !chosen.value.length) return null
  try { return { preview: await request<RulePreview>(`${url}/preview`, { method: 'POST', body: { targets: chosen.value } }), problem: null } }
  catch (error) { return { preview: null, problem: problemOf(error) } }
}, { watch: [chosen] })

const use = () => act(async () => {
  await send(`${url}/approve`, 'POST', { targets: chosen.value })
  finished.value = true
  await navigateTo(`/rules?year=${draft.value?.year}`)
}, 'Your rules are updated')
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
  <div class="mx-auto max-w-xl space-y-8">
    <template v-if="draft">
      <div>
        <BackToRules :year="draft.year" />
        <h1 class="text-xl font-semibold text-highlighted">{{ draft.proposals.length ? `Changes for ${draft.year}` : 'No changes to use' }}</h1>
        <p class="mt-1 text-sm text-muted wrap-anywhere">
          Found in <a v-if="draft.url" :href="draft.url" target="_blank" rel="noopener noreferrer" class="underline">{{ draft.title }}</a><template v-else>{{ draft.title }}</template>
        </p>
      </div>

      <p v-if="!draft.proposals.length">{{ draft.refused.length ? 'None of the changes could be confirmed.' : `Nothing in it changes the rules for ${draft.year}.` }} If you expected something, read it yourself and change the rule by hand.</p>
      <ul v-else class="space-y-6">
        <li v-for="p in draft.proposals" :key="p.target" class="flex gap-3">
          <UCheckbox v-if="draft.proposals.length > 1" :model-value="!leftOut.includes(p.target)" :aria-label="`Use the change to ${p.name}`" class="mt-0.5" @update:model-value="on => include(p.target, on)" />
          <div class="min-w-0 space-y-1 wrap-anywhere">
            <p class="font-medium text-highlighted">{{ p.name }}</p>
            <p v-for="line in p.lines" :key="line">{{ keepAmounts(line) }}</p>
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

      <section v-if="draft.proposals.length" class="rounded-xl bg-elevated p-4" aria-live="polite" :aria-busy="status === 'pending'">
        <p v-if="!chosen.length" class="text-muted">Tick at least one change to use.</p>
        <p v-else-if="effect?.problem" class="text-error">{{ effect.problem }}</p>
        <RuleEffect v-else-if="effect?.preview" :preview="effect.preview" :year="draft.year" />
      </section>

      <div class="flex flex-wrap justify-between gap-2">
        <UButton label="Remove" color="error" variant="ghost" @click="remove" />
        <UButton v-if="draft.proposals.length" label="Use these changes" :loading="busy" :disabled="!effect?.preview || status === 'pending'" @click="use" />
      </div>
    </template>
    <div v-else>
      <UButton label="Tax rules" icon="i-lucide-arrow-left" color="neutral" variant="link" class="mb-2 px-0" to="/rules" />
      <h1 class="text-xl font-semibold text-highlighted">Nothing to check here</h1>
      <p class="mt-1 text-muted">These changes were used or removed.</p>
    </div>
  </div>
</template>
