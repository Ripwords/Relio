<script setup lang="ts">
const { role, spouseOf, year, claimedBy } = defineProps<{ role: 'taxpayer' | 'child', spouseOf?: string, /** The year being married is asked about, when adding a spouse. */ year?: number, claimedBy?: string, submit: string }>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()
const name = ref('')
const birthDate = ref('')
const married = ref(true)
const gender = ref<'female' | 'male'>()

async function save(): Promise<void> {
  const body = role === 'child'
    ? { role, name: name.value, birthDate: birthDate.value, claimedBy }
    : { role, name: name.value, birthDate: birthDate.value || null, gender: gender.value ?? null, spouseOf }
  const ok = await act(async () => {
    await send('/api/people', 'POST', body)
    if (spouseOf && year && married.value) await send(`/api/people/${spouseOf}/year/${year}`, 'PUT', { maritalStatus: 'married' })
  })
  if (ok) emit('done')
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="save">
    <UFormField label="Name"><UInput v-model="name" class="w-full" required maxlength="120" autocomplete="off" autofocus /></UFormField>
    <UFormField label="Date of birth" :help="role === 'child' ? undefined : 'Some reliefs depend on age.'">
      <UInput v-model="birthDate" type="date" class="w-full" required max="2100-12-31" min="1900-01-01" />
    </UFormField>
    <UFormField v-if="role === 'taxpayer'" label="Gender" help="Only the breastfeeding equipment relief depends on this.">
      <URadioGroup v-model="gender" :items="genderItems" orientation="horizontal" />
    </UFormField>
    <UCheckbox v-if="spouseOf && year" v-model="married" :label="`We were married in ${year}`" />
    <UButton type="submit" :label="submit" block :loading="busy" />
  </form>
</template>
