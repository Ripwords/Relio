<script setup lang="ts">
import type { YearView } from '~~/server/services/year'
import { sideWorkOf } from '~~/shared/side-work'

const { view, showBasis = false } = defineProps<{ view: YearView, showBasis?: boolean }>()
const links = computed(() => incomeOrder(view.sources).map((source) => {
  const slips = view.payslips.find(p => p.sourceId === source.id)
  const details: string[] = []
  if (source.kind === 'job') {
    details.push(source.endDate ? `Job to ${source.endDate.startsWith(String(view.year)) ? shortDay(source.endDate) : day(source.endDate)}` : 'Job')
    if (slips?.expected) details.push(`${slips.found} of ${plural(slips.expected, 'payslip')}`)
  }
  else if (source.kind === 'side') details.push({ oneOff: 'One-off work', ongoing: 'Ongoing work', business: 'Business', none: 'Side work' }[sideWorkOf(source) ?? 'none'])
  else details.push('Other income')
  if (showBasis || source.basis === 'unknown') details.push(incomeBasis[source.basis])
  return { source, detail: details.join(' · ') }
}))
</script>

<template>
  <ul class="divide-y divide-default" aria-label="Jobs and income sources">
    <li v-for="{ source, detail } in links" :key="source.id">
      <NuxtLink :to="{ path: '/income', hash: '#income-' + source.id }" class="value-row with-action group min-h-14 py-2">
        <span class="row-title group-hover:text-primary">{{ source.name }}</span>
        <span v-if="source.basis !== 'unknown'" class="money">{{ rm(source.sen) }}</span>
        <UIcon name="i-lucide-chevron-right" class="row-end row-span-2 row-start-1" />
        <span class="col-span-2 text-sm text-muted">{{ detail }}</span>
      </NuxtLink>
    </li>
  </ul>
</template>
