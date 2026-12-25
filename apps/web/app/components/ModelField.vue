<script setup lang="ts">
const { models, lookup } = defineProps<{ models: string[], lookup: { state: 'idle' | 'busy' } | { state: 'failed', why: string } }>()
const model = defineModel<string>({ required: true })
const help = computed(() => lookup.state === 'busy' ? 'Looking up the models you can use.' : models.length ? 'Choose one, or type its name.' : 'Type its name as the service writes it.')
</script>

<template>
  <UFormField label="Model" :help="help" :error="lookup.state === 'failed' ? lookup.why : undefined">
    <UInputMenu v-model="model" mode="autocomplete" open-on-click :items="models" :loading="lookup.state === 'busy'" autocomplete="off" autocapitalize="off" spellcheck="false" class="w-full" required maxlength="200" />
  </UFormField>
</template>
