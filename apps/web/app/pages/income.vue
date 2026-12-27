<script setup lang="ts">
import type { IncomeAction } from '~/components/IncomeCard.vue'
import type { RemovedSource } from '~~/server/services/income'

useHead({ title: 'Income · Relio' })
const route = useRoute()
const scope = await useScope()
const { view } = await useYear(scope)
await useProof(scope)
if (!scope.person.value) await navigateTo('/')

const kinds = [
  { change: 'newJob', label: 'A job', detail: 'Monthly pay, promotions and bonuses', icon: 'i-lucide-briefcase' },
  { change: 'side', label: 'Freelance or side gigs', detail: 'Payments and what you spent', icon: 'i-lucide-store' },
  { change: 'other', label: 'Other income', detail: 'Rent, royalties and anything else', icon: 'i-lucide-coins' },
] as const
type Adding = 'add' | typeof kinds[number]['change']
const entryKind = { pay: 'rate', bonus: 'bonus', payment: 'paid', cost: 'cost' } as const
const isEntryAction = (action: string): action is keyof typeof entryKind => action in entryKind

const sources = computed(() => incomeOrder(view.value?.sources ?? []))
/** What this person removed and can still put back. It stays here after the message with Undo has gone. */
const removedUrl = computed(() => scope.person.value ? `/api/income/removed?person=${scope.person.value.id}` : null)
const request = useRequestFetch()
const { data: removed } = await useAsyncData('income-removed', async () => removedUrl.value ? request<RemovedSource[]>(removedUrl.value) : [], { watch: [removedUrl] })
const { act, busy } = useAct()
const putBack = (source: RemovedSource) => act(() => send(`/api/income/${source.id}/restore`, 'POST'), `${source.name} is back`)
const asked = (name: string): string | undefined => {
  const value = route.query[name]
  return typeof value === 'string' ? value : undefined
}

/** What the address asks for, or null when it no longer fits the records. */
const form = computed(() => {
  const change = asked('change')
  if (!change) return null
  if (change === 'add' || kinds.some(k => k.change === change)) {
    const title = { add: 'Add income', newJob: 'Add a job', side: 'Add freelance or side work', other: 'Add other income' }[change as Adding]
    return { is: change as Adding, title, description: change === 'add' ? 'What sort of income is it?' : `For ${scope.year.value}` }
  }
  if (change === 'instalments') return { is: 'instalments' as const, title: 'Instalments paid to LHDN', description: 'Tax you paid yourself after LHDN sent you a CP500 notice.' }
  const source = sources.value.find(s => s.id === asked('source'))
  if (!source) return null
  if (change === 'edit') return { is: 'edit' as const, source, title: source.name, description: `Details and figures for ${scope.year.value}` }
  if (change === 'leftJob') return source.kind === 'job' ? { is: 'leftJob' as const, source, title: `When did you leave ${source.name}?`, description: undefined } : null
  if (!isEntryAction(change) || (source.kind === 'job') !== (change === 'pay' || change === 'bonus')) return null
  const kind = entryKind[change]
  const id = asked('entry')
  const pay = source.pay.find(p => p.id === id)
  const entry = kind === 'rate' ? pay && { id: pay.id, date: pay.from, amountSen: pay.monthlySen, label: null } : source.events.find(e => e.id === id && e.kind === kind)
  if (id && !entry) return null
  const title = { rate: source.pay.length && !entry ? 'Pay changed' : 'Monthly pay', bonus: 'Bonus', paid: entry ? 'Payment' : 'Add a payment', cost: entry ? 'Cost' : 'Add a cost' }[kind]
  return { is: 'entry' as const, source, kind, entry, title, description: source.name }
})

// Coming from the Year page the address ends in one card's ID. Without one, the router would jump to the top.
const go = (query: Record<string, string>, replace = false, card?: string) =>
  navigateTo({ path: '/income', query, hash: route.hash && card ? `#income-${card}` : route.hash }, { replace })
const openAdd = (change: Adding) => go({ change })
const openCard = (source: string, change: IncomeAction, entry?: string) => go({ change, source, ...(entry ? { entry } : {}) }, false, source)
const close = () => go({}, true)
const confirm = useConfirm()
const typed = ref(false)
watch(() => route.fullPath, () => { typed.value = false })
async function leave(): Promise<void> {
  if (!typed.value || await confirm('Close without saving?', 'What you entered here is lost.', 'Close without saving')) await close()
}
// Removing an entry, or moving it to another year, takes its form away before the form can close itself.
watch(form, (now) => { if (!now && asked('change')) void close() })

const total = computed(() => sources.value.reduce((n, s) => n + s.sen, 0))
const jobs = computed(() => sources.value.filter(s => s.kind === 'job').length)
/** LHDN only asks for instalments on income that is not from a job. */
const mayPayInstalments = computed(() => !!view.value?.instalmentsSen || sources.value.some(s => s.kind !== 'job'))
const keepSen = computed(() => (view.value?.asideSen ?? 0) - (view.value?.instalmentsSen ?? 0))
const partial = computed(() => sources.value.some(s => s.basis === 'unknown'))
// With pay still missing, the rate this income is taxed at is not known.
const showReminder = computed(() => !partial.value && !view.value?.filed && keepSen.value > 0 && rmAbout(keepSen.value) !== rmAbout(0))
</script>

<template>
  <div v-if="view && scope.person.value" class="page-stack">
    <div class="page-head">
      <h1 id="income-overview" class="scroll-mt-24 text-xl font-semibold text-highlighted">{{ sources.length ? `Income in ${view.year}` : `Add your income for ${view.year}` }}</h1>
      <div class="flex max-w-full flex-wrap items-center gap-2">
        <ScopeBar :scope="scope" />
        <UButton v-if="sources.length" label="Add income" icon="i-lucide-plus" @click="openAdd('add')" />
      </div>
    </div>

    <section v-if="sources.length" class="panel py-2" aria-label="Income overview">
      <div class="value-row with-action min-h-12 border-b border-default">
        <h2 class="font-semibold">{{ partial ? 'Total so far' : 'Total income' }}</h2>
        <span class="money text-lg font-semibold text-highlighted">{{ rm(total) }}</span>
      </div>
      <IncomeLinks :view="view" />
      <FoldSection title="Monthly breakdown" class="border-t border-default">
        <IncomeMonths :view="view" :today="scope.today.value" breakdown />
      </FoldSection>
    </section>

    <section v-if="view.jobOffers.length" class="panel" aria-labelledby="job-offers">
      <h2 id="job-offers" class="font-medium text-highlighted">From your payslips</h2>
      <p class="mt-1 text-sm text-muted">Your payslips show {{ view.jobOffers.length === 1 ? 'a job that is' : 'jobs that are' }} not recorded here. Add one and its pay, rises, bonuses and tax come from them. Nothing counts until you press, and you can undo it.</p>
      <JobOffers class="mt-3" :offers="view.jobOffers" :person-id="scope.person.value.id" :today="scope.today.value" :solid="!sources.length" />
    </section>
    <TransferGroups :compact="!!sources.length" :person-id="scope.person.value.id" :year="view.year" :sources="sources" />

    <div v-if="!sources.length" class="empty-state">
      <p class="text-muted">{{ view.jobOffers.length ? 'Or enter your income yourself.' : 'Add a job, side work or other income to see your total.' }}</p>
      <UButton :label="view.jobOffers.length ? 'Add income another way' : 'Add income'" size="lg" :color="view.jobOffers.length ? 'neutral' : 'primary'" :variant="view.jobOffers.length ? 'outline' : 'solid'" @click="openAdd('add')" />
    </div>
    <template v-else>
      <IncomeCard v-for="s in sources" :key="`${s.id}:${view.year}`" :source="s" :year="view.year" :today="scope.today.value" :payslips="view.payslips.find(p => p.sourceId === s.id)" @open="(action: IncomeAction, entry?: string) => openCard(s.id, action, entry)" />
      <section v-if="showReminder || mayPayInstalments" aria-label="Tax on other income" class="panel divide-y divide-default py-1">
        <div v-if="showReminder" class="py-3">
          <h2 class="text-balance">Keep about <span class="whitespace-nowrap">{{ rmAbout(keepSen) }}</span> aside for tax</h2>
          <p class="mt-1 text-sm text-muted">{{ jobs ? 'Your employer takes tax only from your pay, not from your other income here.' : 'No tax is taken from this income as you earn it.' }} <template v-if="view.instalmentsSen">This is after your instalments. </template>It is due when you file, by {{ day(view.due) }}.</p>
        </div>
        <button v-if="mayPayInstalments" type="button" class="value-row w-full py-3 text-left" :class="{ 'with-action': view.instalmentsSen }" @click="go({ change: 'instalments' })">
          <span class="min-w-0"><span class="block font-medium text-highlighted">Instalments paid to LHDN</span><span class="block text-sm text-muted">Only if you got a CP500 notice</span></span>
          <span v-if="view.instalmentsSen" class="money">{{ rm(view.instalmentsSen) }}</span>
          <span v-else class="font-medium text-primary">Add</span>
          <UIcon v-if="view.instalmentsSen" name="i-lucide-pencil" class="row-end" />
        </button>
      </section>
    </template>

    <section v-if="removed?.length" aria-label="Removed income" class="space-y-1">
      <p v-for="r in removed" :key="r.id" class="flex items-center gap-3 px-4 text-sm text-muted">
        <span class="min-w-0 grow wrap-anywhere">
          Removed · {{ r.name }}<span class="hidden sm:inline"> · </span>
          <span class="block max-sm:first-letter:uppercase sm:inline-block">kept until {{ day(r.goesOn) }}</span>
        </span>
        <UButton label="Undo" variant="link" class="shrink-0 px-0" :aria-label="`Undo removing ${r.name}`" :disabled="busy" @click="putBack(r)" />
      </p>
    </section>

    <!-- A press outside must not throw away a half-filled form. Esc and the close button ask first once something is typed. -->
    <UModal :open="!!form" :title="form?.title" :description="form?.description" :content="{ onPointerDownOutside: (e: Event) => e.preventDefault() }" @update:open="(open: boolean) => { if (!open) leave() }">
      <template #body>
        <div v-if="form" :key="route.fullPath" @input="typed = true" @change="typed = true">
          <ul v-if="form.is === 'add'" class="divide-y divide-default">
            <li v-for="k in kinds" :key="k.change">
              <button type="button" class="flex min-h-14 w-full items-center gap-3 py-2 text-left" @click="openAdd(k.change)">
                <UIcon :name="k.icon" class="size-5 shrink-0 text-muted" />
                <span class="min-w-0 grow"><span class="block text-highlighted">{{ k.label }}</span><span class="block text-sm text-muted">{{ k.detail }}</span></span>
                <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
              </button>
            </li>
          </ul>
          <JobForm v-else-if="form.is === 'newJob'" :person-id="scope.person.value.id" :year="view.year" :today="scope.today.value" @done="close" />
          <WorkForm v-else-if="form.is === 'side' || form.is === 'other'" :kind="form.is" :person-id="scope.person.value.id" :year="view.year" @done="close" />
          <InstalmentsForm v-else-if="form.is === 'instalments'" :person-id="scope.person.value.id" :year="view.year" :paid-sen="view.instalmentsSen" @done="close" />
          <LastDayForm v-else-if="form.is === 'leftJob'" :source="form.source" @done="close" />
          <EntryForm v-else-if="form.is === 'entry'" :source="form.source" :kind="form.kind" :entry="form.entry" :year="view.year" @done="close" />
          <SourceForm v-else-if="form.is === 'edit'" :source="form.source" :year="view.year" :ea-open="scope.today.value > `${view.year}-12-31`" @done="close" />
        </div>
      </template>
    </UModal>
  </div>
</template>
