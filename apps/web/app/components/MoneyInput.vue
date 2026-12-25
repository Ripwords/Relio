<script setup lang="ts">
defineOptions({ inheritAttrs: false })
const sen = defineModel<number | null>({ required: true })
const text = ref(sen.value === null ? '' : plainAmount(sen.value))
const wrong = ref(false)

watch(sen, (value) => {
  if (senFromInput(text.value) !== value) text.value = value === null ? '' : plainAmount(value)
})
function typed(value: string | number): void {
  text.value = String(value)
  const parsed = senFromInput(text.value)
  wrong.value = parsed === undefined
  sen.value = parsed ?? null
}
function tidy(): void { if (!wrong.value && sen.value !== null) text.value = plainAmount(sen.value) }
</script>

<template>
  <div>
    <UInput v-bind="$attrs" :model-value="text" inputmode="decimal" autocomplete="off" class="w-full" placeholder="0.00" :color="wrong ? 'error' : undefined" :highlight="wrong" :aria-invalid="wrong" @update:model-value="typed" @blur="tidy">
      <template #leading><span class="text-sm text-muted">RM</span></template>
    </UInput>
    <p v-if="wrong" class="mt-1 text-sm text-error">Enter an amount such as 1,250.50.</p>
  </div>
</template>
