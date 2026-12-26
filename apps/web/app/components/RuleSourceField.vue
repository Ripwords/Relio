<script setup lang="ts">
const source = defineModel<string>({ required: true })
</script>

<template>
  <UFormField label="Where you read it" hint="Optional" help="Such as Budget 2027 speech. It is shown with the rule."><UInput v-model="source" class="w-full" maxlength="200" /></UFormField>
</template>
