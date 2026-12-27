<script setup lang="ts">
import type { JobOffer } from '~~/shared/payslip-jobs'

/** Jobs the payslips in Records show that are not recorded as income. One press adds one, with its pay from the payslips. Nothing counts before. */
const { offers, personId, today, solid = false } = defineProps<{ offers: JobOffer[], personId: string, today: string, /** The main thing to do where it is shown. */ solid?: boolean }>()
const { act, busy } = useAct()
const toast = useToast()
const adding = ref<string | null>(null)
async function add(offer: JobOffer): Promise<void> {
  adding.value = offer.key
  let sourceId: string | undefined
  const done = await act(async () => { ({ sourceId } = await send<{ sourceId: string }>('/api/income/from-payslips', 'POST', { personId, key: offer.key, documentIds: offer.documentIds })) })
  adding.value = null
  if (!done || !sourceId) return
  const [id, added] = [`job-offer-${sourceId}`, sourceId]
  toast.add({ id, title: `${offer.name} added as a job`, description: 'Its pay comes from your payslips. Check it on the Income page.', color: 'success', icon: 'i-lucide-check', duration: 10_000, actions: [{
    label: 'Undo', size: 'md' as const, color: 'neutral' as const, variant: 'outline' as const,
    onClick: () => { toast.remove(id); void act(() => send(`/api/income/${added}`, 'DELETE'), 'Job removed. Your payslips are still in Records.') },
  }] })
}
</script>

<template>
  <ul class="divide-y divide-default">
    <li v-for="(offer, i) in offers" :key="offer.key" class="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0">
      <p class="min-w-0 grow basis-48">
        <span class="block font-medium text-highlighted wrap-anywhere">{{ offer.name }}</span>
        <span class="block text-sm text-muted">{{ jobOfferLine(offer, today) }}</span>
      </p>
      <UButton label="Add as a job" :variant="solid && i === 0 ? 'solid' : 'soft'" class="shrink-0" :loading="busy && adding === offer.key" :disabled="busy && adding !== offer.key" @click="add(offer)" />
    </li>
  </ul>
</template>
