<script setup lang="ts">
const { role, spouseOf, claimedBy } = defineProps<{ role: 'taxpayer' | 'child', spouseOf?: string, claimedBy?: string, submit: string }>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()
const name = ref('')
const birthDate = ref('')
const marriedSince = ref('')
const gender = ref<'female' | 'male'>()

async function save(): Promise<void> {
  const body = role === 'child'
    ? { role, name: name.value, birthDate: birthDate.value, claimedBy }
    : { role, name: name.value, birthDate: birthDate.value || null, gender: gender.value ?? null, spouseOf, marriedSince: spouseOf ? Number(marriedSince.value) : undefined }
  if (await act(() => send('/api/people', 'POST', body))) emit('done')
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
    <UFormField v-if="spouseOf" label="Married since" help="The year you married. Earlier years count as single.">
      <UInput v-model="marriedSince" inputmode="numeric" pattern="(19|20)[0-9]{2}" maxlength="4" class="w-full" required autocomplete="off" />
    </UFormField>
    <UButton type="submit" :label="submit" block :loading="busy" />
  </form>
</template>
