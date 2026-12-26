<script setup lang="ts">
useHead({ title: 'Add · Relio' })
const route = useRoute()
const scope = await useScope()
const { view } = await useYear(scope)
const { upload, uploading } = useUpload(scope)
if (!scope.person.value) await navigateTo('/')

/** Income has its own page now. Links made before it still land on the right form. */
const incomeChanges = ['newJob', 'side', 'other', 'leftJob', 'bonus', 'pay']
const change = typeof route.query.change === 'string' ? route.query.change : null
if (change && incomeChanges.includes(change)) {
  const jobs = view.value?.sources.filter(s => s.kind === 'job' && (change !== 'leftJob' || !s.endDate)) ?? []
  const source = typeof route.query.source === 'string' ? route.query.source : jobs.length === 1 ? jobs[0]?.id : undefined
  const needsJob = !['newJob', 'side', 'other'].includes(change)
  await navigateTo({ path: '/income', query: needsJob ? source ? { change, source } : {} : { change } }, { replace: true })
}
const claiming = computed(() => route.query.change === 'claim')
const relief = computed(() => typeof route.query.relief === 'string' ? route.query.relief : null)
const others = computed(() => [
  { label: 'Income', detail: view.value?.sources.length ? 'A job, side work, pay change, bonus or payment' : 'A job, side work or anything else you were paid for', icon: 'i-lucide-wallet', to: view.value?.sources.length ? '/income' : '/income?change=add' },
  { label: 'Relief without a receipt yet', detail: null, icon: 'i-lucide-receipt-text', to: '/add?change=claim' },
])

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
    <div v-if="claiming" class="space-y-5">
      <UButton to="/add" label="Back" icon="i-lucide-arrow-left" color="neutral" variant="ghost" class="-ml-2" />
      <h1 class="text-xl font-semibold text-highlighted">Add a claim for {{ scope.year.value }}</h1>
      <ClaimForm :person-id="scope.person.value.id" :year="scope.year.value" :children="view.children" :code="relief" @done="navigateTo('/year')" />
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
        <h2 class="text-sm font-medium text-muted">Without a document</h2>
        <ul class="mt-2 divide-y divide-default">
          <li v-for="item in others" :key="item.to">
            <NuxtLink :to="item.to" class="flex min-h-14 items-center gap-3 py-2">
              <UIcon :name="item.icon" class="size-5 shrink-0 text-muted" />
              <span class="min-w-0 grow"><span class="block text-highlighted">{{ item.label }}</span><span v-if="item.detail" class="block text-sm text-muted">{{ item.detail }}</span></span>
              <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
            </NuxtLink>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
