<script setup lang="ts">
defineOptions({ inheritAttrs: false })
const sen = defineModel<number | null>({ required: true })
const text = ref(sen.value === null ? '' : plainAmount(sen.value))
const wrong = ref(false)
const input = useTemplateRef('input')
const problem = 'Enter an amount such as 1,250.50.'

watch(sen, (value) => {
  if (senFromInput(text.value) === value) return
  text.value = value === null ? '' : plainAmount(value)
  wrong.value = false
})
function typed(value: string | number): void {
  text.value = String(value)
  const parsed = senFromInput(text.value)
  wrong.value = parsed === undefined
  // The last good amount stays, and the form around it cannot be sent until this is put right.
  if (parsed !== undefined) sen.value = parsed
}
watch(wrong, bad => input.value?.inputRef?.setCustomValidity(bad ? problem : ''))
function tidy(): void { if (!wrong.value && sen.value !== null) text.value = plainAmount(sen.value) }
</script>

<template>
  <div>
    <UInput v-bind="$attrs" ref="input" :model-value="text" inputmode="decimal" autocomplete="off" class="w-full" placeholder="0.00" :color="wrong ? 'error' : undefined" :highlight="wrong" :aria-invalid="wrong" @update:model-value="typed" @blur="tidy">
      <template #leading><span class="text-sm text-muted">RM</span></template>
    </UInput>
    <p v-if="wrong" class="mt-1 text-sm text-error">{{ problem }}</p>
  </div>
</template>
