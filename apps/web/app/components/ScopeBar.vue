<script setup lang="ts">
const { scope } = defineProps<{ scope: Scope }>()
const years = computed(() => scope.person.value?.years ?? [])
</script>

<template>
  <div class="flex max-w-full flex-wrap items-center gap-1">
    <USelect
      v-if="scope.people.value.length > 1" :model-value="scope.person.value?.id" aria-label="Person" class="max-w-full ps-2"
      :items="scope.people.value.map(p => ({ label: p.name, value: p.id }))" @update:model-value="scope.choosePerson"
    />
    <USelect v-if="years.length > 1" v-model="scope.year.value" aria-label="Tax year" class="ps-2" :items="years.map(y => ({ label: String(y), value: y }))" />
  </div>
</template>
