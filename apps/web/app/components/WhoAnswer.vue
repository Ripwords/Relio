<script setup lang="ts">
import type { WhoAnswer } from '~~/shared/suggestions'

/** Who a suggested claim was for, asked where the claim is listed. Choosing saves it. The claim is still only suggested. */
/** `claimIds`: bills that are the same but for their date ask once, and the answer goes to each. */
const { claimIds, answers, name } = defineProps<{ claimIds: readonly string[], answers: WhoAnswer[], name: string }>()
const emit = defineEmits<{ answered: [] }>()
const { act, busy } = useAct()
const key = (a: WhoAnswer): string => `${a.claimant}:${a.childId ?? ''}`
const items = computed(() => answers.map(a => ({ label: a.name ?? claimantLabels[a.claimant], value: key(a) })))
const chosen = ref<string>()
/** An answer that could not be saved does not stay looking chosen. */
async function answer(value: string | undefined): Promise<void> {
  const picked = answers.find(a => key(a) === value)
  if (!picked) return
  chosen.value = value
  // Said as soon as it is saved: the reload that follows takes this question off the page, and nothing can be said from it after that.
  const saved = await act(async () => {
    for (const id of claimIds) await send(`/api/claims/${id}`, 'PATCH', { claimant: picked.claimant, childId: picked.childId })
    emit('answered')
  })
  if (!saved) chosen.value = undefined
}
</script>

<template>
  <URadioGroup
    :model-value="chosen" :items="items" orientation="horizontal" legend="Who was it for?" :disabled="busy" :aria-label="`Who was ${name} for?`"
    :ui="{ fieldset: 'min-w-0 flex-wrap gap-x-4 gap-y-2', item: 'min-w-0 max-w-full', wrapper: 'min-w-0 wrap-anywhere', legend: 'font-normal text-warning' }" @update:model-value="answer"
  />
</template>
