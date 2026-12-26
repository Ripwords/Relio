<script setup lang="ts">
/**
 * For secrets that are not the Relio sign-in. A real password field would have the browser fill in the
 * saved sign-in, or offer to replace it with what is typed here, whatever autocomplete says.
 */
defineOptions({ inheritAttrs: false })
const value = defineModel<string>({ required: true })
const shown = ref(false)
</script>

<template>
  <UInput
    v-model="value" v-bind="$attrs" type="text" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore
    :ui="{ base: shown ? '' : '[-webkit-text-security:disc]', trailing: 'pe-1' }"
  >
    <template #trailing>
      <UButton :icon="shown ? 'i-lucide-eye-off' : 'i-lucide-eye'" :aria-label="shown ? 'Hide what I typed' : 'Show what I typed'" color="neutral" variant="link" @click="shown = !shown" />
    </template>
  </UInput>
</template>
