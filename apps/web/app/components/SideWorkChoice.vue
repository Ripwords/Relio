<script setup lang="ts">
import { PAID_HOW, PAID_HOW_HELP, type PaidHow } from '~~/shared/side-work'

/** The one place a person says how they are paid for side work. Nothing is chosen for them. */
const { required = false, job = true, legend = 'How are you paid for it?' } = defineProps<{
  required?: boolean
  /** Whether being on a payroll can be answered here. Left out where a job is already offered beside it. */
  job?: boolean
  legend?: string
}>()
const how = defineModel<PaidHow | undefined>({ required: true })
const items = computed(() => PAID_HOW.filter(h => job || h.value !== 'job'))
</script>

<template>
  <div class="space-y-2">
    <URadioGroup v-model="how" :legend="legend" :required="required" :items="items" :ui="{ legend: 'font-medium text-highlighted', label: 'text-base', description: 'text-sm' }" />
    <p class="text-sm text-muted">{{ PAID_HOW_HELP }}</p>
  </div>
</template>
