<script setup lang="ts">
/** The controls for one condition. A new object goes up on every change, so the page keeps one plain value. */
const part = defineModel<ConditionPart>({ required: true })
const answer = (is: boolean): string => is ? 'yes' : 'no'
</script>

<template>
  <div v-if="part.op === 'onceEveryYears'" class="flex flex-wrap items-start gap-2">
    <span class="py-1.5">Once every</span>
    <NumberInput :model-value="part.years" required :min="2" :max="50" aria-label="Number of years" class="w-16" @update:model-value="n => { if (n) part = { op: 'onceEveryYears', years: n } }" />
    <span class="py-1.5">years</span>
  </div>

  <div v-else-if="part.op === 'onceBetween'" class="grid grid-cols-2 items-start gap-3">
    <UFormField label="First year"><NumberInput :model-value="part.from" required :min="2000" :max="2100" @update:model-value="n => { if (n && part.op === 'onceBetween') part = { ...part, from: n } }" /></UFormField>
    <UFormField label="Last year"><NumberInput :model-value="part.to" required :min="2000" :max="2100" @update:model-value="n => { if (n && part.op === 'onceBetween') part = { ...part, to: n } }" /></UFormField>
  </div>

  <UCheckboxGroup v-else-if="part.op === 'maritalStatus'" :model-value="part.in" :items="maritalItems" aria-label="Marital status" @update:model-value="chosen => { part = { op: 'maritalStatus', in: maritalChoice(chosen) } }" />

  <URadioGroup v-else-if="part.op === 'gender'" :model-value="part.is" :items="[{ label: 'Women only', value: 'female' }, { label: 'Men only', value: 'male' }]" aria-label="Women or men only" @update:model-value="is => { part = { op: 'gender', is: is === 'male' ? 'male' : 'female' } }" />

  <div v-else-if="part.op === 'fact'" class="space-y-3">
    <USelect :model-value="part.key" :items="factItems" aria-label="What it is about" class="w-full" @update:model-value="key => { if (part.op === 'fact') part = { ...part, key } }" />
    <URadioGroup :model-value="answer(part.is)" :items="mustBeItems" aria-label="What it must be" @update:model-value="is => { if (part.op === 'fact') part = { ...part, is: is === 'yes' } }" />
  </div>

  <p v-else-if="part.op === 'jointAssessment'">You and your spouse file together.</p>

  <div v-else-if="part.op === 'housingInterest'" class="space-y-3">
    <div class="grid gap-3 sm:grid-cols-2">
      <UFormField label="Agreement signed from"><UInput :model-value="part.signedFrom" type="date" required class="w-full" @update:model-value="d => { if (part.op === 'housingInterest') part = { ...part, signedFrom: String(d) } }" /></UFormField>
      <UFormField label="Up to"><UInput :model-value="part.signedTo" type="date" required class="w-full" @update:model-value="d => { if (part.op === 'housingInterest') part = { ...part, signedTo: String(d) } }" /></UFormField>
    </div>
    <UFormField label="Years in a row it can be claimed"><NumberInput :model-value="part.years" required :min="1" :max="50" class="w-16" @update:model-value="n => { if (n && part.op === 'housingInterest') part = { ...part, years: n } }" /></UFormField>
  </div>

  <div v-else-if="part.op === 'dependentAge'" class="space-y-2">
    <div class="grid grid-cols-2 items-start gap-3">
      <UFormField label="Youngest"><NumberInput :model-value="part.min" :max="120" @update:model-value="min => { if (part.op === 'dependentAge') part = { ...part, min } }" /></UFormField>
      <UFormField label="Oldest"><NumberInput :model-value="part.max" :max="120" @update:model-value="max => { if (part.op === 'dependentAge') part = { ...part, max } }" /></UFormField>
    </div>
    <p class="text-sm text-muted">Their age on 31 December. Leave one empty if there is no such limit.</p>
  </div>

  <div v-else-if="part.op === 'dependentUnderAgeInYear'" class="space-y-2">
    <div class="flex flex-wrap items-start gap-2">
      <span class="py-1.5">Under</span>
      <NumberInput :model-value="part.age" required :min="1" :max="120" aria-label="Age" class="w-16" @update:model-value="n => { if (n) part = { op: 'dependentUnderAgeInYear', age: n } }" />
    </div>
    <p class="text-sm text-muted">The year of the birthday still counts.</p>
  </div>

  <UCheckboxGroup v-else-if="part.op === 'dependentEducation'" :model-value="part.in" :items="educationItems" aria-label="What the child is studying" @update:model-value="chosen => { part = { op: 'dependentEducation', in: educationChoice(chosen) } }" />

  <div v-else-if="part.op === 'dependentFact'" class="space-y-3">
    <USelect :model-value="part.key" :items="childFactItems" aria-label="What it is about" class="w-full" @update:model-value="key => { if (part.op === 'dependentFact') part = { ...part, key } }" />
    <URadioGroup :model-value="answer(part.is)" :items="mustBeItems" aria-label="What it must be" @update:model-value="is => { if (part.op === 'dependentFact') part = { ...part, is: is === 'yes' } }" />
  </div>
</template>
