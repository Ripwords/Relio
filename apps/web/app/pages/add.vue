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

/** The claim a receipt is being added for. What is added here is attached to it. */
const attachTo = computed(() => typeof route.query.claim === 'string' ? view.value?.claims.find(c => c.id === route.query.claim) ?? null : null)
const proof = computed(() => attachTo.value?.expects.length === 1 && attachTo.value.expects[0] === 'officialReceipt' ? 'receipt' : 'document')
const { act } = useAct()
const toast = useToast()
/** Attaches what was just added to the claim it was added for. True when there is nothing more to look at. */
async function attachAll(claim: { id: string, name: string }, ids: string[]): Promise<boolean> {
  const attached = await act(async () => { for (const id of ids) await send(`/api/documents/${id}/link`, 'POST', { claimId: claim.id }) }, `Attached to ${claim.name}`)
  if (!attached) return false
  // Reading a receipt can suggest a claim of its own, which may be for this same spending.
  const also = view.value?.claims.some(c => c.id !== claim.id && c.status === 'suggested' && c.documentIds.some(id => ids.includes(id)))
  if (also) toast.add({ title: 'Reading it also suggested a claim. Remove that one if it is for the same spending.', color: 'info', icon: 'i-lucide-info', duration: 10_000 })
  return !also
}

const camera = useTemplateRef('camera')
const picker = useTemplateRef('picker')
async function picked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const files = [...input.files ?? []]
  input.value = ''
  if (!scope.person.value || !files.length) return
  await added(await upload(files, scope.person.value.id, scope.year.value))
}
/** Where to go once documents are in, however they came. */
async function added(sent: { id: string, personId: string, year: number }[]): Promise<void> {
  const claim = attachTo.value
  if (claim && sent.length && await attachAll(claim, sent.map(d => d.id))) return void await navigateTo('/year')
  const [only] = sent
  if (only && sent.length === 1) {
    // A copy can already be filed under someone else or another year.
    scope.choosePerson(only.personId)
    scope.year.value = only.year
    await navigateTo({ path: '/records', query: { document: only.id } })
  }
  else if (sent.length) await navigateTo('/records')
}

/** An email already in a connected mailbox is fetched from there, by its link or by a search. */
const { data: mailboxes } = await useFetch('/api/mailboxes', { key: 'mailboxes' })
const lookInMail = useMailLookup()
const hasMail = computed(() => mailboxes.value?.some(m => m.personId === scope.person.value?.id) ?? false)

const phoneLink = usePhoneLink()
async function fromPhone(): Promise<void> {
  const person = scope.person.value
  if (!person) return
  const sent = await phoneLink(person.id, scope.year.value, scope.people.value.length > 1 ? person.name : undefined)
  if (!sent.length) return
  await refreshNuxtData()
  await added(sent)
}
</script>

<template>
  <div v-if="view && scope.person.value" class="mx-auto max-w-md">
    <div v-if="claiming" class="space-y-5">
      <UButton to="/add" label="Back" icon="i-lucide-arrow-left" color="neutral" variant="ghost" class="-ml-2" />
      <h1 class="text-xl font-semibold text-highlighted">Add a claim for {{ scope.year.value }}</h1>
      <ClaimForm :view="view" :code="relief" @done="navigateTo('/year')" />
    </div>
    <div v-else class="space-y-8">
      <div v-if="attachTo" class="space-y-3">
        <UButton to="/year" label="Back" icon="i-lucide-arrow-left" color="neutral" variant="ghost" class="-ml-2" />
        <h1 class="text-xl font-semibold text-highlighted">Add the {{ proof }} for {{ attachTo.name }}</h1>
        <p class="text-sm text-muted">Your claim of {{ rm(attachTo.amountSen) }} for {{ scope.year.value }}. What you add here is attached to it.</p>
      </div>
      <div v-else class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-xl font-semibold text-highlighted">Add</h1>
        <ScopeBar :scope="scope" />
      </div>
      <section class="space-y-3">
        <UButton label="Take a photo" icon="i-lucide-camera" size="xl" block :loading="!!uploading" @click="camera?.click()" />
        <UButton label="Choose files" icon="i-lucide-upload" size="xl" block color="neutral" variant="outline" :disabled="!!uploading" @click="picker?.click()" />
        <!-- A phone has its own camera. This is for a computer, with the phone beside it. -->
        <UButton label="Add from your phone" icon="i-lucide-qr-code" size="xl" block color="neutral" variant="ghost" class="pointer-coarse:hidden" :disabled="!!uploading" @click="fromPhone" />
        <UButton v-if="hasMail && !attachTo" label="Paste an email link" icon="i-lucide-mail-search" size="xl" block color="neutral" variant="ghost" :disabled="!!uploading" @click="lookInMail({ personId: scope.person.value.id })" />
        <p class="text-sm text-muted" aria-live="polite">{{ uploading ? `Adding ${uploading}` : 'Photos and PDFs. Keep the paper originals too.' }}</p>
        <input ref="camera" type="file" accept="image/*" capture="environment" class="hidden" aria-label="Take a photo" @change="picked">
        <input ref="picker" type="file" accept="image/jpeg,image/png,image/heic,image/heif,application/pdf,.heic,.heif" multiple class="hidden" aria-label="Choose files" @change="picked">
      </section>
      <section v-if="!attachTo">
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
