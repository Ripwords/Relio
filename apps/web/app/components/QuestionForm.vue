<script setup lang="ts">
import type { Missing } from '@relio/tax-engine'
import { factKeys, TRAVEL_LEVY, type EducationLevel, type FactKey, type MaritalStatus } from '@relio/tax-rules'
import type { YearView } from '~~/server/services/year'
import { singleSinceMarriage } from '~~/shared/married-since'

/** One question the estimate is waiting on, whatever it is about. */
const { question, view } = defineProps<{ question: Missing, view: YearView }>()
const emit = defineEmits<{ done: [] }>()
const { act, busy } = useAct()

const child = computed(() => view.children.find(c => c.id === question.dependentId))
const fact = computed(() => (factKeys as readonly string[]).includes(question.key) ? question.key as FactKey : null)
const childQuestion = computed(() => {
  const name = child.value?.name ?? 'your child'
  switch (question.key) {
    case 'isDisabled': return `Is ${name} registered as disabled with the Welfare Department?`
    case 'isMarried': return `Was ${name} married in ${view.year}?`
    case 'incomeExceedsRelief': return `Did ${name} earn more in ${view.year} than the relief you would claim?`
    default: return null
  }
})
const reliefName = computed(() => {
  if (question.code === TRAVEL_LEVY) return 'the departure levy rebate'
  const all = view.possible.reliefs.flatMap(r => [r, ...r.children])
  return all.find(r => r.code === question.code)?.name ?? 'this relief'
})
const claim = computed(() => {
  const id = [...view.confirmed.claims, ...view.possible.claims].find(c => c.missing.some(m => m.key === question.key && m.dependentId === question.dependentId))?.id
  return view.claims.find(c => c.id === id)
})

const marital = ref<MaritalStatus | undefined>(view.person.maritalStatus ?? undefined)
/** Said before saving, with the way out, so nobody has to be refused first. */
const notSingle = computed(() => singleSinceMarriage(marital.value, view.year, view.person.marriedSince))
const gender = ref(view.person.gender ?? undefined)
const birthDate = ref('')
const education = ref<EducationLevel | undefined>(child.value?.education ?? undefined)
const past = computed(() => {
  const first = question.code === TRAVEL_LEVY ? 2019 : view.year - 4
  return Array.from({ length: view.year - first }, (_, i) => first + i)
})
const pastYears = ref<string[]>([])
const property = reactive({
  priceSen: view.person.property.priceSen, agreementDate: view.person.property.agreementDate ?? '',
  firstInterestYear: view.person.property.firstInterestYear ? String(view.person.property.firstInterestYear) : '',
  sharePercent: String(view.person.property.sharePercent),
})

const yearUrl = computed(() => `/api/people/${view.person.id}/year/${view.year}`)
async function put(url: string, method: 'PUT' | 'PATCH', body: Record<string, unknown>): Promise<void> {
  if (await act(() => send(url, method, body))) emit('done')
}
const answer = (yes: boolean): Promise<void> => fact.value
  ? put(yearUrl.value, 'PUT', { facts: { [fact.value]: yes } })
  : put(`/api/children/${question.dependentId}/year/${view.year}`, 'PUT', { [question.key]: yes })
const saveProperty = (): Promise<void> => put(yearUrl.value, 'PUT', {
  property: {
    priceSen: property.priceSen, agreementDate: property.agreementDate || null,
    firstInterestYear: property.firstInterestYear ? Number(property.firstInterestYear) : null, sharePercent: Number(property.sharePercent),
  },
})
</script>

<template>
  <div v-if="fact || childQuestion" class="space-y-4">
    <p class="font-medium text-highlighted">{{ fact ? factQuestions[fact] : childQuestion }}</p>
    <div class="flex gap-2">
      <UButton label="Yes" color="neutral" variant="outline" class="min-w-20 justify-center" :disabled="busy" @click="answer(true)" />
      <UButton label="No" color="neutral" variant="outline" class="min-w-20 justify-center" :disabled="busy" @click="answer(false)" />
    </div>
  </div>

  <form v-else-if="question.key === 'maritalStatus'" class="space-y-4" @submit.prevent="put(yearUrl, 'PUT', { maritalStatus: marital })">
    <UFormField :label="`What is your marital status at the end of ${view.year}?`"><URadioGroup v-model="marital" :items="maritalItems" /></UFormField>
    <p v-if="notSingle" class="text-sm">
      You married in {{ view.person.marriedSince }}. Choose Divorced or Widowed, or <NuxtLink to="/settings?change=married#people" class="text-primary underline">change the year you married</NuxtLink>.
    </p>
    <UButton type="submit" label="Save" :loading="busy" :disabled="!marital || notSingle" />
  </form>

  <form v-else-if="question.key === 'gender'" class="space-y-4" @submit.prevent="put(`/api/people/${view.person.id}`, 'PATCH', { gender })">
    <UFormField label="What is your gender?" help="The breastfeeding equipment relief is for women only."><URadioGroup v-model="gender" :items="genderItems" /></UFormField>
    <UButton type="submit" label="Save" :loading="busy" :disabled="!gender" />
  </form>

  <form v-else-if="question.key === 'birthDate'" class="space-y-4" @submit.prevent="put(`/api/people/${question.dependentId ?? view.person.id}`, 'PATCH', { birthDate })">
    <UFormField :label="child ? `When was ${child.name} born?` : 'When were you born?'"><UInput v-model="birthDate" type="date" class="w-full" required /></UFormField>
    <UButton type="submit" label="Save" :loading="busy" />
  </form>

  <form v-else-if="question.key === 'education'" class="space-y-4" @submit.prevent="put(`/api/children/${question.dependentId}/year/${view.year}`, 'PUT', { education })">
    <UFormField :label="`What was ${child?.name ?? 'your child'} studying in ${view.year}?`"><URadioGroup v-model="education" :items="educationItems" /></UFormField>
    <UButton type="submit" label="Save" :loading="busy" :disabled="!education" />
  </form>

  <form v-else-if="question.key === 'history'" class="space-y-4" @submit.prevent="put(`/api/people/${view.person.id}/prior-claims`, 'PUT', { code: question.code, years: pastYears.map(Number) })">
    <UFormField :label="`In which earlier years did you claim ${reliefName}?`" help="Leave them all empty if you never did.">
      <UCheckboxGroup v-model="pastYears" :items="past.map(y => String(y))" />
    </UFormField>
    <UButton type="submit" label="Save" :loading="busy" />
  </form>

  <div v-else-if="(question.key === 'claimant' || question.key === 'dependent') && claim" class="space-y-4">
    <p class="font-medium text-highlighted">{{ claim.name }} · {{ rm(claim.amountSen) }}</p>
    <ClaimForm :view="view" :claim="claim" @done="emit('done')" />
  </div>

  <form v-else class="space-y-4" @submit.prevent="saveProperty">
    <p class="font-medium text-highlighted">About the home you are paying a loan on</p>
    <UFormField label="Price on the sale and purchase agreement"><MoneyInput v-model="property.priceSen" /></UFormField>
    <UFormField label="Date the agreement was signed"><UInput v-model="property.agreementDate" type="date" class="w-full" /></UFormField>
    <UFormField label="First year you paid interest"><UInput v-model="property.firstInterestYear" inputmode="numeric" pattern="20[0-9]{2}" maxlength="4" class="w-full" placeholder="2026" /></UFormField>
    <UFormField label="Your share of the interest, in percent"><UInput v-model="property.sharePercent" inputmode="numeric" pattern="100|[1-9]?[0-9]" class="w-full" /></UFormField>
    <UButton type="submit" label="Save" :loading="busy" />
  </form>
</template>
