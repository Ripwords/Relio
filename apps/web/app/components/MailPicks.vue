<script setup lang="ts">
import type { PickOffer } from '~~/server/services/mail-search'

/** After keeping mail Relio did not recognise: the one thing that stops the next one being missed. */
const { offers } = defineProps<{ offers: PickOffer[] }>()
const emit = defineEmits<{ /** Every sender offered now has its rule. */ done: [] }>()
const { act, busy } = useAct()
/** Senders given a rule since the page was opened, so an offer shown in two places goes from both with one press. */
const made = useState('mail-picks-made', () => new Set<string>())
/** One sender is offered once, however many of the person's mailboxes its mail was kept from. The rule is made in each of those. */
const senders = computed(() => [...Map.groupBy(offers.filter(o => !made.value.has(o.sender)), o => o.sender).values()])
async function always(own: PickOffer[]): Promise<void> {
  if (!await act(async () => {
    for (const { senderName: _, ...rule } of own) await send('/api/mail-picks', 'POST', rule)
  }, 'Picked up from now on')) return
  made.value = new Set([...made.value, ...own.map(o => o.sender)])
  if (!senders.value.length) emit('done')
}
</script>

<template>
  <div v-if="senders.length" class="space-y-3">
    <p class="text-default">Kept in Records. Relio did not recognise this mail by itself, so next month's would be missed too.</p>
    <div v-for="[offer, ...rest] in senders" :key="offer!.sender" class="space-y-2 rounded-xl border border-default p-3">
      <p class="min-w-0 text-highlighted wrap-anywhere">Always pick up mail like this from {{ offer!.senderName ?? offer!.sender }}</p>
      <p class="text-sm text-muted wrap-anywhere">{{ offer!.sender }}<template v-if="offer!.words">, with “{{ offer!.words }}” in the subject</template>. You can remove this in Settings, under Email.</p>
      <UButton label="Always pick up" :loading="busy" @click="always([offer!, ...rest])" />
    </div>
  </div>
</template>
