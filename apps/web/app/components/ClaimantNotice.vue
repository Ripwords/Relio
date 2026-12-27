<script setup lang="ts">
import { addChildReason, familyReason, spouseReason } from '~~/shared/claimants'

const { problem, year } = defineProps<{ problem: string, year: number }>()
const emit = defineEmits<{ leave: [] }>()
const scope = await useScope()
function details(): void {
  scope.year.value = year
  emit('leave')
}
</script>

<template>
  <p class="text-sm text-warning">
    <template v-if="problem === addChildReason">This relief is for a child. <NuxtLink to="/settings#people" class="underline">Add your child in Settings.</NuxtLink></template>
    <template v-else-if="problem === spouseReason">This relief is for a spouse. <NuxtLink to="/year#details" class="underline" @click="details">Check your marital status on Year.</NuxtLink></template>
    <template v-else-if="problem === familyReason">This relief is for a spouse or child. Check <NuxtLink to="/year#details" class="underline" @click="details">Year</NuxtLink> or <NuxtLink to="/settings#people" class="underline">add your child in Settings.</NuxtLink></template>
    <template v-else>{{ problem }}</template>
  </p>
</template>
