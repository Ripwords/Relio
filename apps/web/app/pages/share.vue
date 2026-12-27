<script setup lang="ts">
import { NOT_SAVED, notSaved, sharedFrom } from '~~/shared/share'

useHead({ title: 'Shared · Relio' })
const { saved, had, refused } = sharedFrom(useRoute().query)
const problems = NOT_SAVED.flatMap((reason) => {
  const count = refused[reason]
  return count ? [notSaved[reason](count)] : []
})
const ids = [...saved, ...had]
if (!ids.length && !problems.length) await navigateTo('/', { replace: true })
const scope = await useScope()
const { data: documents } = await useFetch('/api/shared', { query: { ids: ids.join(',') }, immediate: ids.length > 0 })
type Item = NonNullable<typeof documents.value>[number]

const pick = (list: string[]): Item[] => list.flatMap(id => documents.value?.find(d => d.id === id) ?? [])
const lists = computed(() => [
  { title: null, items: pick(saved) },
  { title: saved.length ? 'Already in Relio' : null, items: pick(had) },
].filter(l => l.items.length))
const title = saved.length ? 'Saved to Relio' : had.length ? 'Already in Relio' : 'Nothing was saved'
const where = (d: Item): string => [scope.people.value.length > 1 ? scope.people.value.find(p => p.id === d.personId)?.name : null, d.year].filter(Boolean).join(', ')

async function open(d: Item): Promise<void> {
  scope.choosePerson(d.personId)
  scope.year.value = d.year
  await navigateTo({ path: '/records', query: { document: d.id } })
}
</script>

<template>
  <div class="page-stack">
    <div>
      <h1 class="text-xl font-semibold text-highlighted">{{ title }}</h1>
      <p v-if="saved.length" class="mt-1 text-muted">Open a document to sort it now, or find it later in Records.</p>
    </div>
    <UAlert v-for="problem in problems" :key="problem" color="neutral" variant="subtle" icon="i-lucide-circle-alert" :title="problem" />
    <section v-for="list in lists" class="panel" :key="list.title ?? ''">
      <h2 v-if="list.title" class="text-sm font-medium text-muted">{{ list.title }}</h2>
      <ul class="divide-y divide-default">
        <li v-for="d in list.items" :key="d.id">
          <button type="button" class="line" @click="open(d)">
            <UIcon name="i-lucide-file" class="size-5 shrink-0 text-muted" />
            <span class="col-span-2 min-w-0"><span class="block wrap-anywhere text-highlighted">{{ d.fileName }}</span><span class="block text-sm text-muted">{{ where(d) }}</span></span>
            <UIcon name="i-lucide-chevron-right" class="row-end" />
          </button>
        </li>
      </ul>
    </section>
    <UButton to="/" label="Done" size="xl" class="w-full sm:w-auto" />
  </div>
</template>
