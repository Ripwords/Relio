<script setup lang="ts">
import type { DonationFields, RateFields, RebateFields } from '~~/shared/rules'

/** Tax rates, rebates or donations. */
type Fields = RateFields | RebateFields | DonationFields
const { fields, busy } = defineProps<{ fields: Fields, busy: boolean }>()
const emit = defineEmits<{ save: [Fields] }>()

let key = 0
const row = (fromSen: number | null = null, rateBp?: number) => ({ key: key++, fromSen, rateBp })
const rates = ref(fields.kind === 'rates' ? fields.rates.map(r => row(r.fromSen, r.rateBp)) : [])
const rebates = ref<Record<'selfSen' | 'spouseSen' | 'incomeLimitSen', number | null>>(fields.kind === 'rebates' ? { ...fields } : { selfSen: null, spouseSen: null, incomeLimitSen: null })
const percent = ref(fields.kind === 'donations' ? fields.percentOfIncome : undefined)

function save(): void {
  if (fields.kind === 'rates') emit('save', { kind: 'rates', rates: rates.value.map(r => ({ fromSen: r.fromSen ?? 0, rateBp: r.rateBp ?? 0 })).sort((a, b) => a.fromSen - b.fromSen) })
  else if (fields.kind === 'rebates') emit('save', { kind: 'rebates', selfSen: rebates.value.selfSen ?? 0, spouseSen: rebates.value.spouseSen ?? 0, incomeLimitSen: rebates.value.incomeLimitSen ?? 0 })
  else emit('save', { kind: 'donations', percentOfIncome: percent.value ?? 0 })
}
</script>

<template>
  <form class="space-y-6" @submit.prevent="save">
    <div v-if="fields.kind === 'rates'" class="space-y-3">
      <p class="text-sm text-muted">Each rate is for the part of your income above its amount, up to the next one.</p>
      <div class="grid grid-cols-[minmax(0,1fr)_6rem_2rem] items-start gap-2">
        <span class="text-sm font-medium">Income above</span><span class="col-span-2 text-sm font-medium">Rate</span>
        <template v-for="(r, i) in rates" :key="r.key">
          <span v-if="i === 0" class="py-1.5 tabular-nums">RM 0</span>
          <MoneyInput v-else v-model="r.fromSen" required :aria-label="`Income above, rate ${i + 1}`" />
          <NumberInput v-model="r.rateBp" hundredths :max="100" suffix="%" required :aria-label="`Rate ${i + 1}`" />
          <UButton v-if="i > 0" icon="i-lucide-trash-2" color="neutral" variant="ghost" :aria-label="`Remove rate ${i + 1}`" @click="rates.splice(i, 1)" />
          <span v-else />
        </template>
      </div>
      <UButton label="Add a rate" icon="i-lucide-plus" color="neutral" variant="outline" @click="rates.push(row())" />
    </div>
    <template v-else-if="fields.kind === 'rebates'">
      <p class="text-sm text-muted">A rebate comes off the tax itself.</p>
      <UFormField label="For you"><MoneyInput v-model="rebates.selfSen" required /></UFormField>
      <UFormField label="For your spouse"><MoneyInput v-model="rebates.spouseSen" required /></UFormField>
      <UFormField label="Highest income that gets it" help="Income after reliefs."><MoneyInput v-model="rebates.incomeLimitSen" required /></UFormField>
    </template>
    <UFormField v-else label="Highest share of your income that counts" help="For gifts to approved organisations.">
      <NumberInput v-model="percent" :max="100" suffix="%" required class="w-24" />
    </UFormField>
    <slot />
    <UButton type="submit" size="lg" block label="Save" :loading="busy" />
  </form>
</template>
