<script setup lang="ts">
import type { RuleFields } from '~~/shared/rules'

const route = useRoute()
const scope = await useScope()
if (!scope.person.value) await navigateTo('/')
const target = String(route.params.target)
const year = Number(route.query.year) || scope.year.value
const { data: rule, error } = await useFetch('/api/rules/detail', { key: `rule-${year}-${target}`, query: { year, target } })
useHead({ title: () => `${rule.value?.name ?? 'Tax rules'} · Relio` })

const { propose, problem, doing, saving, act } = useRuleChange(year)
const busy = computed(() => doing.value !== null || saving.value)
const source = ref('')
const list = `/rules?year=${year}`
const status = computed(() => rule.value?.own ? `Added by you for ${year}` : rule.value?.changed && !rule.value.off ? `Changed by you for ${year}` : `Rule for ${year}`)
/** Switched off and nothing else is said above, and switching it on takes it back. */
const differs = computed(() => !!rule.value && !rule.value.own && rule.value.differences.length > (rule.value.off ? 1 : 0))

const save = (fields: RuleFields) => propose(
  { action: 'change', target, fields },
  { title: 'Save this change?', action: 'Save', done: 'Saved', source: source.value.trim(), to: list },
)
const turn = (action: 'on' | 'off') => propose({ action, target }, action === 'off'
  ? { title: `Switch off ${rule.value?.name}?`, action: 'Switch off', done: 'Switched off' }
  : { title: `Switch on ${rule.value?.name}?`, action: 'Switch on', done: 'Switched on' })
const takeBack = () => propose({ action: 'useShipped', target }, rule.value?.own
  ? { title: `Remove ${rule.value.name}?`, action: 'Remove', done: 'Removed', to: list }
  : { title: 'Use Relio’s version?', action: 'Use Relio’s', done: 'Using Relio’s version' })
const keepMine = () => act(() => send('/api/rules/edits', 'POST', { year, change: { action: 'keepMine', target } }), 'Kept yours')
</script>

<template>
  <div class="page-stack">
    <div>
      <BackToRules :year="year" />
      <template v-if="rule">
        <h1 class="text-xl font-semibold text-highlighted wrap-anywhere">{{ rule.name }}</h1>
        <p class="mt-1 text-sm text-muted">{{ status }}</p>
      </template>
      <h1 v-else class="text-xl font-semibold text-highlighted">Rule not found</h1>
      <p v-if="error" class="mt-1 text-muted">{{ loadProblem(error) }}</p>
    </div>

    <template v-if="rule">
      <section v-if="rule.relioChanged" class="space-y-3 notice">
        <h2 class="font-medium text-highlighted">Relio updated this rule after you changed it</h2>
        <ul class="space-y-1"><li v-for="line in rule.relioChanged" :key="line" class="wrap-anywhere">{{ keepAmounts(line) }}</li></ul>
        <p class="text-sm text-muted">Yours is in use until you choose.</p>
        <div class="flex flex-wrap gap-2">
          <UButton label="Keep mine" color="neutral" variant="outline" :loading="saving && !doing" :disabled="busy" @click="keepMine" />
          <UButton label="Use Relio’s" color="neutral" variant="outline" :loading="doing === 'useShipped'" :disabled="busy" @click="takeBack" />
        </div>
      </section>

      <section v-if="rule.off" class="notice">
        <p class="font-medium text-highlighted">Switched off</p>
        <p class="mt-1 text-sm">It counts for nothing in {{ year }}{{ rule.inside.length ? `, and neither does anything inside it: ${rule.inside.join(', ')}` : '' }}.{{ rule.claims ? ` ${plural(rule.claims, 'claim')} not counted.` : '' }}</p>
      </section>

      <section v-if="differs">
        <h2 class="font-medium text-highlighted">Different from Relio’s version</h2>
        <ul class="mt-1 space-y-1 text-sm"><li v-for="line in rule.differences" :key="line" class="wrap-anywhere">{{ keepAmounts(line) }}</li></ul>
      </section>

      <p v-if="rule.off && problem" class="text-error" role="alert">{{ problem }}</p>
      <ReliefForm class="panel" v-else-if="rule.fields.kind === 'relief' && !rule.off" :key="JSON.stringify(rule.fields)" :fields="rule.fields" :words="rule.conditionWords" :year="year" :busy="doing === 'change'" action="Save" @save="save" @input="problem = null">
        <RuleSourceField v-model="source" />
        <p v-if="problem" class="text-error" role="alert">{{ problem }}</p>
      </ReliefForm>
      <FiguresForm class="panel" v-else-if="rule.fields.kind !== 'relief'" :key="JSON.stringify(rule.fields)" :fields="rule.fields" :busy="doing === 'change'" @save="save" @input="problem = null">
        <RuleSourceField v-model="source" />
        <p v-if="problem" class="text-error" role="alert">{{ problem }}</p>
      </FiguresForm>

      <div v-if="rule.fields.kind === 'relief' || rule.changed" class="flex flex-wrap gap-2">
        <UButton v-if="rule.fields.kind === 'relief'" :label="rule.off ? 'Switch on' : 'Switch off'" color="neutral" variant="outline" :loading="doing === 'on' || doing === 'off'" :disabled="busy" @click="turn(rule.off ? 'on' : 'off')" />
        <UButton v-if="rule.own" label="Remove" color="error" variant="ghost" :loading="doing === 'useShipped'" :disabled="busy" @click="takeBack" />
        <UButton v-if="differs && !rule.relioChanged" label="Use Relio’s version" color="neutral" variant="outline" :loading="doing === 'useShipped'" :disabled="busy" @click="takeBack" />
      </div>

      <section>
        <h2 class="font-medium text-highlighted">Where this comes from</h2>
        <p class="mt-1 text-sm wrap-anywhere">
          <a v-if="rule.source.url" :href="rule.source.url" target="_blank" rel="noopener noreferrer" class="inline-flex min-h-11 items-center underline underline-offset-4">{{ rule.source.title }}</a>
          <template v-else>{{ rule.source.title }}</template>
        </p>
        <blockquote v-for="q in rule.source.quotes" :key="q" class="mt-2 border-l-2 border-default pl-3 text-sm text-muted wrap-anywhere">{{ q }}</blockquote>
      </section>

      <div class="border-t border-default">
        <FoldSection title="Technical details"><p class="text-sm text-muted wrap-anywhere">Rule code: {{ rule.target }}</p></FoldSection>
      </div>
    </template>
  </div>
</template>
