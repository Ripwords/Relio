<script setup lang="ts">
import type { ReliefResult } from '@relio/tax-engine'

const { relief, ended } = defineProps<{ relief: ReliefResult, depth?: number, /** The year, once it is over and nothing more can be paid for it. */ ended?: number }>()
const share = computed(() => relief.capSen ? Math.min(100, relief.allowedSen / relief.capSen * 100) : 0)
</script>

<template>
  <div class="py-3" :class="depth ? 'pl-4' : ''">
    <div class="flex items-baseline justify-between gap-4">
      <span class="min-w-0" :class="depth ? 'text-sm' : 'text-highlighted'">{{ relief.name }}</span>
      <span class="shrink-0 text-sm tabular-nums">{{ rm(relief.allowedSen) }}<span v-if="relief.capSen !== null && !relief.automatic" class="text-muted"> of {{ rm(relief.capSen) }}</span></span>
    </div>
    <UProgress v-if="!depth && relief.capSen && !relief.automatic" :model-value="share" size="sm" class="mt-2" :aria-label="`${relief.name} used`" />
    <p v-if="!depth && relief.leftSen > 0 && relief.couldSaveSen > 0" class="mt-1.5 text-sm text-muted">{{ ended ? `${rm(relief.leftSen)} not used. Any ${ended} receipts you missed could save up to ${rmAbout(relief.couldSaveSen)}.` : `${rm(relief.leftSen)} left, worth up to ${rmAbout(relief.couldSaveSen)} in tax` }}</p>
    <p v-else-if="relief.claimedSen > relief.allowedSen && relief.allowedSen > 0 && !depth" class="mt-1.5 text-sm text-muted">{{ rm(relief.claimedSen) }} in total. Only the limit counts.</p>
    <ReliefLine v-for="child in relief.children.filter(c => c.allowedSen > 0)" :key="child.code" :relief="child" :depth="(depth ?? 0) + 1" />
  </div>
</template>
