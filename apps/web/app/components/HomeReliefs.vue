<script setup lang="ts">
import { NuxtLink } from '#components'
import type { YearView } from '~~/server/services/year'
import { ringgit } from '~~/shared/checks'
import type { Idea } from '~~/shared/savings'
import type { ReliefBar } from '~/utils/home'

/** Each relief this person can use, as a bar of what is used against its limit. The long tail is folded away. */
const { view, today, idea } = defineProps<{ view: YearView, today: string, /** The way to pay less that is worth the most, while the year is open. */ idea?: Idea | null }>()
const open = computed(() => !view.filed && today <= lastSpendingDay(view.year))
const found = computed(() => reliefBars(view, open.value))
const summary = computed(() => {
  if (found.value.totalSen !== view.confirmed.reliefSen) return 'Includes estimates'
  return open.value ? `Open until ${shortDay(lastSpendingDay(view.year))}` : `Used in ${view.year}`
})
const all = ref(false)
const shown = computed(() => all.value ? found.value.bars : found.value.bars.slice(0, found.value.lead))
/** What is left of a relief. A filed year takes no more claims, so what the room would have been worth is not said. */
const room = (bar: ReliefBar) => reliefRoom(view.filed ? { ...bar, worthSen: 0 } : bar, open.value)
/** The reliefs whose unused limits inside are unfolded. */
const unfolded = ref<string[]>([])
const link = (code: string | null) => code && !view.filed ? { path: '/add', query: { change: 'claim', relief: code } } : null
</script>

<template>
  <section v-if="found.bars.length" aria-label="Reliefs">
    <FoldSection title="Reliefs" :amount="rm(found.totalSen)" :hint="summary">
      <ul class="mt-1 divide-y divide-default">
        <li v-for="bar in shown" :key="bar.name">
          <component :is="link(bar.code) ? NuxtLink : 'div'" :to="link(bar.code) ?? undefined" class="block py-3" :aria-label="link(bar.code) ? `Add a claim under ${bar.name}` : undefined">
            <span class="flex items-baseline justify-between gap-3">
              <span class="min-w-0 text-highlighted">{{ bar.name }}</span>
              <span class="money shrink-0 text-sm text-default">{{ rm(bar.usedSen) }}<span v-if="bar.capSen !== null" class="text-muted"> / {{ rm(bar.capSen) }}</span></span>
            </span>
            <UsedBar :share="bar.share" class="mt-2" />
            <span v-if="room(bar)" class="mt-1.5 block text-sm text-muted">{{ room(bar) }}</span>
          </component>
          <!-- A part with a limit of its own has its own bar, so the room above is never read as open to it. Unused ones stay folded. -->
          <ul v-if="bar.parts.length" class="pb-2 pl-4">
            <li v-for="part in bar.parts.filter(p => p.usedSen > 0 || unfolded.includes(bar.name))" :key="part.name">
              <component :is="link(part.code) ? NuxtLink : 'div'" :to="link(part.code) ?? undefined" class="block min-h-11 py-2" :aria-label="link(part.code) ? `Add a claim under ${part.name}` : undefined">
                <span class="flex items-baseline justify-between gap-3">
                  <span class="min-w-0 text-sm text-default">{{ part.name }}</span>
                  <span class="money shrink-0 text-sm text-default">{{ rm(part.usedSen) }}<span class="text-muted"> / {{ rm(part.capSen ?? 0) }}</span></span>
                </span>
                <UsedBar :share="part.share" class="mt-1.5" />
                <span v-if="room(part)" class="mt-1 block text-sm text-muted">{{ room(part) }}</span>
              </component>
            </li>
            <li v-if="bar.parts.some(p => p.usedSen <= 0)">
              <UButton
                :label="unfolded.includes(bar.name) ? 'Hide unused limits' : plural(bar.parts.filter(p => p.usedSen <= 0).length, bar.parts.some(p => p.usedSen > 0) ? 'more limit inside' : 'limit inside', bar.parts.some(p => p.usedSen > 0) ? 'more limits inside' : 'limits inside')"
                :aria-expanded="unfolded.includes(bar.name)" color="neutral" variant="link" class="px-0"
                @click="unfolded = unfolded.includes(bar.name) ? unfolded.filter(n => n !== bar.name) : [...unfolded, bar.name]"
              />
            </li>
          </ul>
        </li>
      </ul>
      <UButton v-if="!all && found.bars.length > shown.length" :label="`Show all ${found.bars.length}`" color="neutral" variant="link" class="px-0" @click="all = true" />
      <p v-if="found.automaticSen > 0" class="mt-1 text-sm text-muted">The total includes {{ rm(found.automaticSen) }} in automatic reliefs. <NuxtLink to="/year" class="inline-flex min-h-11 items-center text-primary underline underline-offset-4">See every relief</NuxtLink></p>
    </FoldSection>
    <NuxtLink v-if="idea" :to="idea.action.to" class="mb-3 flex items-center gap-3 rounded-lg bg-elevated px-4 py-3">
      <span class="min-w-0 grow"><span class="block text-sm text-muted">A way to pay less</span><span class="block text-highlighted">{{ idea.title }}</span><span class="block text-sm text-muted">{{ idea.detail }}</span></span>
      <span class="shrink-0 text-right"><span class="money block font-medium text-highlighted">{{ ringgit(idea.savesSen) }}</span><span class="block text-sm text-muted">less tax</span></span>
    </NuxtLink>
  </section>
</template>
