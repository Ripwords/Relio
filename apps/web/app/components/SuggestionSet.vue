<script setup lang="ts">
import { tickState, type Repeat } from '~~/shared/suggestion-groups'
import type { Suggested } from '~~/shared/suggestions'

const { repeat, sorted, ticked } = defineProps<{
  repeat: Repeat | null
  sorted?: Suggested | null
  title?: string
  ticked: string[]
  busy: boolean
}>()
const emit = defineEmits<{ tick: [ids: string[], on: boolean] }>()
const expanded = ref(false)
const checked = computed(() => repeat && tickState(repeat.ids.filter(id => ticked.includes(id)).length, repeat.ids.length))
const reasons = computed(() => sorted ? reasonsShown(sorted) : [])
const issuer = computed(() => {
  const bill = sorted?.bill
  const who = bill?.claimant && bill.claimant !== 'self' ? bill.childName ?? claimantLabels[bill.claimant] : null
  return [bill?.issuer, who].filter(Boolean).join(' · ')
})
</script>

<template>
  <li class="col-span-full grid grid-cols-subgrid divide-y divide-default">
    <div v-if="repeat && sorted" class="suggestion-row">
      <UCheckbox
        class="suggestion-tick" size="xl" :model-value="checked ?? false" :disabled="busy || !!sorted.hold"
        :aria-label="`${repeat.ids.length} claims, ${title}, ${issuer}, ${rm(repeat.totalSen)}`"
        @update:model-value="on => repeat && emit('tick', repeat.ids, on === true)"
      />
      <button type="button" class="suggestion-text group" :aria-expanded="expanded" @click="expanded = !expanded">
        <span class="min-w-0 text-highlighted group-hover:text-primary">{{ title }}</span>
        <span class="money font-medium text-highlighted">{{ rm(repeat.totalSen) }}</span>
        <UIcon name="i-lucide-chevron-down" class="mt-0.5 size-5 justify-self-center text-muted" :class="{ 'rotate-180': expanded }" />
        <span class="more text-sm text-muted">
          <span class="block">{{ issuer }}</span>
          <span class="block"><span class="font-medium text-default">{{ repeat.ids.length }} × {{ rm(repeat.amountSen) }}</span><template v-if="reasons.length"> · {{ reasons.join(' · ') }}</template></span>
        </span>
      </button>
      <WhoAnswer v-if="sorted.hold === 'who'" class="suggestion-extra" :claim-ids="repeat.ids" :answers="sorted.answers" :name="`${repeat.ids.length} ${title}`" @answered="emit('tick', repeat.ids, true)" />
    </div>
    <slot v-if="!repeat || expanded" />
  </li>
</template>
