<script setup lang="ts">
import type { Claimant } from '@relio/tax-rules'
import type { Condition, ReliefFields } from '~~/shared/rules'

/** One relief. Without `fields` it is a new one. */
const { fields, words = [], year, busy, action } = defineProps<{ fields?: ReliefFields, words?: string[], year: number, busy: boolean, action: string }>()
const emit = defineEmits<{ save: [ReliefFields] }>()

let key = 0
const tier = (maxPriceSen: number | null = null, sen: number | null = null) => ({ key: key++, maxPriceSen, sen })
/** The words stay with their condition, so removing one never mixes up the rest. */
const conditionRow = (condition: Condition, text = '') => ({ key: key++, condition, text })

const limit = fields?.limit
const name = ref(fields?.name ?? '')
const covers = ref(fields?.covers ?? '')
const notes = ref(fields?.notes ?? '')
const claimants = ref<Claimant[]>([...fields?.claimants ?? []])
const kind = ref(limit?.kind ?? 'fixed')
const amount = ref(limit && limit.kind !== 'byPropertyPrice' ? limit.sen : null)
const tiers = ref(limit?.kind === 'byPropertyPrice' ? limit.tiers.map(t => tier(t.maxPriceSen, t.sen)) : [tier()])
const conditions = ref((fields?.conditions ?? []).map((c, i) => conditionRow(c, words[i])))
const tried = ref(false)

const limitKinds = [
  { label: 'One amount', value: 'fixed' as const },
  // Only a relief given by itself, without a claim, can count each child.
  ...limit?.kind === 'perDependent' ? [{ label: 'An amount for each child', value: 'perDependent' as const }] : [],
  { label: 'Depends on the price of the home', value: 'byPropertyPrice' as const },
]
const forChildOnly = computed(() => claimants.value.length === 1 && claimants.value[0] === 'child')
const addItems = computed(() => (forChildOnly.value ? [generalConditions, childConditions] : [generalConditions])
  .map(group => group.map(k => ({ label: conditionLabels[k], onSelect: () => { conditions.value.push(conditionRow([newCondition(k, year)])) } }))))
/** The part that controls can change. Alternatives are shown in words. */
const only = (condition: Condition) => {
  const [part] = condition
  return part && condition.length === 1 && part.op !== 'claimant' ? part : null
}
const shown = computed(() => conditions.value.map(row => ({ row, part: only(row.condition), gap: tried.value ? conditionGap(row.condition) : null })))

function save(): void {
  tried.value = true
  if (conditions.value.some(c => conditionGap(c.condition))) return
  emit('save', {
    kind: 'relief',
    name: name.value.trim(),
    limit: kind.value === 'byPropertyPrice'
      ? { kind: kind.value, tiers: tiers.value.map(t => ({ maxPriceSen: t.maxPriceSen ?? 0, sen: t.sen ?? 0 })) }
      : { kind: kind.value, sen: amount.value ?? 0 },
    covers: covers.value.trim() || null,
    notes: notes.value.trim() || null,
    claimants: claimants.value.length ? [...claimants.value] : null,
    conditions: conditions.value.map(c => c.condition),
  })
}
</script>

<template>
  <form class="space-y-6" @submit.prevent="save">
    <UFormField label="Name"><UInput v-model="name" class="w-full" required maxlength="120" /></UFormField>
    <slot name="after-name" />

    <fieldset class="space-y-3">
      <legend class="mb-1 font-medium text-default">Limit for the year</legend>
      <URadioGroup v-model="kind" :items="limitKinds" aria-label="Kind of limit" />
      <template v-if="kind === 'byPropertyPrice'">
        <div v-for="(t, i) in tiers" :key="t.key" class="flex items-end gap-2">
          <div class="grid min-w-0 grow grid-cols-2 items-start gap-2">
            <UFormField label="Home up to"><MoneyInput v-model="t.maxPriceSen" required /></UFormField>
            <UFormField label="Limit"><MoneyInput v-model="t.sen" required /></UFormField>
          </div>
          <UButton v-if="tiers.length > 1" icon="i-lucide-trash-2" color="neutral" variant="ghost" :aria-label="`Remove home price ${i + 1}`" @click="tiers.splice(i, 1)" />
        </div>
        <UButton label="Add a home price" icon="i-lucide-plus" color="neutral" variant="outline" @click="tiers.push(tier())" />
      </template>
      <MoneyInput v-else v-model="amount" required aria-label="Limit" class="sm:max-w-48" />
    </fieldset>

    <UFormField label="What it covers" hint="Optional"><UTextarea v-model="covers" class="w-full" :rows="3" autoresize maxlength="2000" /></UFormField>

    <UFormField label="Who it can be for" help="Leave all empty if it does not matter.">
      <UCheckboxGroup v-model="claimants" :items="claimantItems(['self', 'spouse', 'child', 'parent', 'grandparent'])" aria-label="Who it can be for" />
    </UFormField>

    <fieldset class="space-y-3">
      <legend class="font-medium text-default">Conditions</legend>
      <p class="text-sm text-muted">{{ conditions.length > 1 ? 'All of them must be met.' : conditions.length ? 'It must be met.' : 'None. Anyone above can use it.' }}</p>
      <div v-for="({ row, part, gap }, i) in shown" :key="row.key" class="space-y-3 rounded-lg border border-default p-3">
        <div class="flex items-start justify-between gap-3">
          <p class="min-w-0 py-1 wrap-anywhere" :class="{ 'font-medium text-highlighted': part }">{{ part ? conditionLabels[part.op] : sentence(row.text) }}</p>
          <UButton icon="i-lucide-trash-2" color="neutral" variant="ghost" class="shrink-0" :aria-label="`Remove condition ${i + 1}`" @click="conditions.splice(i, 1)" />
        </div>
        <ConditionFields v-if="part" :model-value="part" @update:model-value="next => { row.condition = [next] }" />
        <p v-if="gap" class="text-sm text-error" role="alert">{{ gap }}</p>
      </div>
      <UDropdownMenu :items="addItems" :content="{ align: 'start' }">
        <UButton label="Add a condition" icon="i-lucide-plus" color="neutral" variant="outline" />
      </UDropdownMenu>
    </fieldset>

    <UFormField label="Notes" hint="Optional" help="Anything to check yourself."><UTextarea v-model="notes" class="w-full" :rows="2" autoresize maxlength="2000" /></UFormField>
    <slot />
    <UButton type="submit" size="lg" block :label="action" :loading="busy" />
  </form>
</template>
