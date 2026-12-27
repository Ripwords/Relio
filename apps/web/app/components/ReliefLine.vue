<script setup lang="ts">
import type { ReliefResult } from '@relio/tax-engine'
import { limitsInside, overLimitSen } from '~~/shared/limits-inside'

const { relief, ended, limited = false } = defineProps<{ relief: ReliefResult, depth?: number, /** The year, once it is over and nothing more can be paid for it. */ ended?: number, /** A part with a lower limit than the relief it is inside. */ limited?: boolean }>()
const share = computed(() => relief.capSen ? Math.min(100, relief.allowedSen / relief.capSen * 100) : 0)
const inside = computed(() => limitsInside(relief))
const unused = computed(() => inside.value.filter(c => c.allowedSen <= 0).map(c => ({ name: c.name, capSen: c.capSen ?? 0 })))
/** What a part with its own limit still takes, which is never the room of the whole relief. */
const partRoom = computed(() => overLimitSen(relief) > 0 ? `${rm(overLimitSen(relief))} over the limit does not count` : relief.leftSen > 0 ? `${rm(relief.leftSen)} ${ended ? 'not used' : 'left'}` : 'Used in full')
</script>

<template>
  <div class="py-3" :class="depth ? 'pl-4' : ''">
    <div class="flex items-baseline justify-between gap-4">
      <span class="min-w-0" :class="depth ? 'text-sm' : 'text-highlighted'">{{ relief.name }}</span>
      <span class="shrink-0 text-sm tabular-nums">{{ rm(relief.allowedSen) }}<span v-if="relief.capSen !== null && !relief.automatic" class="text-muted"> of {{ rm(relief.capSen) }}</span></span>
    </div>
    <UProgress v-if="(!depth || limited) && relief.capSen && !relief.automatic" :model-value="share" size="sm" class="mt-2" :aria-label="`${relief.name} used`" />
    <p v-if="limited" class="mt-1.5 text-sm text-muted">{{ partRoom }}</p>
    <p v-else-if="!depth && relief.leftSen > 0 && relief.couldSaveSen > 0" class="mt-1.5 text-sm text-muted">{{ roomLine({ ...relief, inside: inside.length > 0 }, ended) }}</p>
    <p v-else-if="relief.claimedSen > relief.allowedSen && relief.allowedSen > 0 && !depth" class="mt-1.5 text-sm text-muted">{{ rm(relief.claimedSen) }} in total. Only the limit counts.</p>
    <ReliefLine v-for="child in relief.children.filter(c => c.allowedSen > 0)" :key="child.code" :relief="child" :depth="(depth ?? 0) + 1" :ended="ended" :limited="inside.includes(child)" />
    <p v-if="unused.length" class="pt-1 pl-4 text-sm text-muted">{{ unusedLine(unused, inside.length > unused.length) }}</p>
  </div>
</template>
