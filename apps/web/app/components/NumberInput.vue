<script setup lang="ts">
defineOptions({ inheritAttrs: false })
/** A number typed by hand. `hundredths` keeps it as a whole count of hundredths, so 24.5 is 2450. */
const { min = 0, max = 9999, hundredths = false } = defineProps<{ min?: number, max?: number, hundredths?: boolean, suffix?: string }>()
const model = defineModel<number | undefined>({ required: true })
const show = (value: number | undefined): string => value === undefined ? '' : String(hundredths ? value / 100 : value)
const text = ref(show(model.value))
const input = useTemplateRef('input')
const problem = computed(() => hundredths ? `Enter a number from ${min} to ${max}.` : `Enter a whole number from ${min} to ${max}.`)

/** Null when it is not a number that fits. */
function parse(typed: string): number | undefined | null {
  const plain = typed.trim()
  if (!plain) return undefined
  if (!(hundredths ? /^\d+(\.\d{0,2})?$/ : /^\d+$/).test(plain) || Number(plain) < min || Number(plain) > max) return null
  return hundredths ? Math.round(Number(plain) * 100) : Number(plain)
}
const wrong = computed(() => parse(text.value) === null)
watch(model, (value) => { if (parse(text.value) !== value) text.value = show(value) })
function typed(value: string | number): void {
  text.value = String(value)
  const parsed = parse(text.value)
  if (parsed !== null) model.value = parsed
}
watch(wrong, bad => input.value?.inputRef?.setCustomValidity(bad ? problem.value : ''))
</script>

<template>
  <div>
    <UInput v-bind="$attrs" ref="input" :model-value="text" :inputmode="hundredths ? 'decimal' : 'numeric'" autocomplete="off" :class="$attrs.class ?? 'w-full'" :color="wrong ? 'error' : undefined" :highlight="wrong" :aria-invalid="wrong" @update:model-value="typed">
      <template v-if="suffix" #trailing><span class="text-sm text-muted">{{ suffix }}</span></template>
    </UInput>
    <p v-if="wrong" class="mt-1 text-sm text-error">{{ problem }}</p>
  </div>
</template>
