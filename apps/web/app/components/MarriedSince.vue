<script setup lang="ts">
import { marriedSinceProblem } from '~~/shared/married-since'

/** The year two people married. One fact for both, so it is asked on the spouse only. */
const year = defineModel<string>({ required: true })
const { required = false, focus = false } = defineProps<{ required?: boolean, /** Put the cursor here when the form opens. */ focus?: boolean }>()
const left = ref(false)
// The server's date, which both Settings forms already have, so the two agree about which year it is.
const { data: household } = useNuxtData<{ today: string }>('household')
const thisYear = computed(() => Number(household.value?.today.slice(0, 4)) || new Date().getFullYear())
// Said once the year is whole, or the field is left, so it does not complain while someone is still typing.
const problem = computed(() => year.value && (left.value || year.value.length >= 4) ? marriedSinceProblem(year.value, thisYear.value) : null)
</script>

<template>
  <UFormField label="Married since" help="The year you married. Earlier years count as single." :error="problem ?? undefined">
    <UInput v-model="year" inputmode="numeric" pattern="(19|20)[0-9]{2}" maxlength="4" class="w-full" :required="required" autocomplete="off" :autofocus="focus" :autofocus-delay="150" @blur="left = true" />
  </UFormField>
</template>
