<script setup lang="ts">
import type { RulePreview } from '~~/shared/rules'

/** What a change does to each person's estimate and to claims. */
const { preview, year } = defineProps<{ preview: RulePreview, year: number }>()
const { data: household } = useFetch('/api/household', { key: 'household' })
const whose = (e: RulePreview['estimates'][number]): string => household.value?.taxpayers[0]?.id === e.personId ? 'Your' : `${e.name}’s`
</script>

<template>
  <div class="space-y-1">
    <p v-for="e in preview.estimates" :key="e.personId" class="wrap-anywhere">
      {{ whose(e) }} {{ year }} tax<template v-if="rmAbout(e.beforeSen) === rmAbout(e.afterSen)"> stays at <span class="whitespace-nowrap">{{ rmAbout(e.afterSen) }}</span>.</template><template v-else>: <span class="whitespace-nowrap">{{ rmAbout(e.beforeSen) }}</span> to <strong class="whitespace-nowrap font-medium text-highlighted">{{ rmAbout(e.afterSen) }}</strong></template>
    </p>
    <p v-if="!preview.estimates.length">{{ year }} has been filed, so no estimate changes.</p>
    <p v-if="preview.claimsStopped">{{ plural(preview.claimsStopped, 'claim') }} will stop counting. {{ preview.claimsStopped === 1 ? 'It stays' : 'They stay' }} in your records.</p>
  </div>
</template>
