<script setup lang="ts">
import type { Change } from '~/components/ChangeForm.vue'

useHead({ title: 'Add · Relio' })
const route = useRoute()
const scope = await useScope()
const { view } = await useYear(scope)
const { upload, uploading } = useUpload(scope)
if (!scope.person.value) await navigateTo('/')

const changes: { change: Change, label: string, icon: string, needsJob?: boolean }[] = [
  { change: 'newJob', label: 'New job', icon: 'i-lucide-briefcase' },
  { change: 'leftJob', label: 'Left a job', icon: 'i-lucide-log-out', needsJob: true },
  { change: 'bonus', label: 'Bonus', icon: 'i-lucide-gift', needsJob: true },
  { change: 'pay', label: 'Pay change', icon: 'i-lucide-trending-up', needsJob: true },
  { change: 'side', label: 'Side income', icon: 'i-lucide-store' },
  { change: 'other', label: 'Other income', icon: 'i-lucide-coins' },
]
const open = computed(() => {
  const asked = route.query.change
  return asked === 'claim' ? 'claim' as const : changes.find(c => c.change === asked)?.change ?? null
})
const sourceId = computed(() => typeof route.query.source === 'string' ? route.query.source : undefined)
const jobs = computed(() => view.value?.sources.filter(s => s.kind === 'job') ?? [])
const offered = computed(() => changes.filter(c => !c.needsJob || jobs.value.some(j => c.change !== 'leftJob' || !j.endDate)))

const camera = useTemplateRef('camera')
const picker = useTemplateRef('picker')
async function picked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = [...input.files ?? []]
  input.value = ''
  if (!scope.person.value || !files.length) return
  const sent = await upload(files, scope.person.value.id, scope.year.value)
  const [only] = sent
  if (only && sent.length === 1) {
    // A copy can already be filed under someone else or another year.
    scope.choosePerson(only.personId)
    scope.year.value = only.year
    await navigateTo({ path: '/records', query: { document: only.id } })
  }
  else if (sent.length) await navigateTo('/records')
}
</script>

<template>
  <div v-if="view && scope.person.value" class="mx-auto max-w-md">
    <ChangeForm
      v-if="open && open !== 'claim'" :key="open" :change="open" :person-id="scope.person.value.id" :year="scope.year.value" :today="scope.today.value"
      :sources="view.sources" :source-id="sourceId" @done="navigateTo('/')" @back="navigateTo('/add')"
    />
    <div v-else-if="open === 'claim'" class="space-y-5">
      <UButton to="/add" label="Back" icon="i-lucide-arrow-left" color="neutral" variant="ghost" class="-ml-2" />
      <h1 class="text-xl font-semibold text-highlighted">Add a claim for {{ scope.year.value }}</h1>
      <ClaimForm :person-id="scope.person.value.id" :year="scope.year.value" :children="view.children" @done="navigateTo('/year')" />
    </div>
    <div v-else class="space-y-8">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-xl font-semibold text-highlighted">Add</h1>
        <ScopeBar :scope="scope" />
      </div>
      <section class="space-y-3">
        <UButton label="Take a photo" icon="i-lucide-camera" size="xl" block :loading="!!uploading" @click="camera?.click()" />
        <UButton label="Choose files" icon="i-lucide-upload" size="xl" block color="neutral" variant="outline" :disabled="!!uploading" @click="picker?.click()" />
        <p class="text-sm text-muted" aria-live="polite">{{ uploading ? `Adding ${uploading}` : 'Photos and PDFs. Keep the paper originals too.' }}</p>
        <input ref="camera" type="file" accept="image/*" capture="environment" class="hidden" aria-label="Take a photo" @change="picked">
        <input ref="picker" type="file" accept="image/jpeg,image/png,image/heic,image/heif,application/pdf,.heic,.heif" multiple class="hidden" aria-label="Choose files" @change="picked">
      </section>
      <section>
        <h2 class="text-sm font-medium text-muted">Something changed</h2>
        <ul class="mt-2 divide-y divide-default">
          <li v-for="item in offered" :key="item.change">
            <NuxtLink :to="{ path: '/add', query: { change: item.change } }" class="flex min-h-12 items-center gap-3 text-highlighted">
              <UIcon :name="item.icon" class="size-5 text-muted" /><span class="grow">{{ item.label }}</span><UIcon name="i-lucide-chevron-right" class="size-5 text-dimmed" />
            </NuxtLink>
          </li>
          <li>
            <NuxtLink :to="{ path: '/add', query: { change: 'claim' } }" class="flex min-h-12 items-center gap-3 text-highlighted">
              <UIcon name="i-lucide-receipt-text" class="size-5 text-muted" /><span class="grow">Relief without a receipt yet</span><UIcon name="i-lucide-chevron-right" class="size-5 text-dimmed" />
            </NuxtLink>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
