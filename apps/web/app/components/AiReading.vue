<script setup lang="ts">
import { AI_SERVICE_KINDS, AI_SERVICES, addressProblem, type AiServiceKind } from '~~/shared/ai-services'

const { data: settings } = await useFetch('/api/settings', { key: 'settings' })
const { data: mailboxes } = await useFetch('/api/mailboxes', { key: 'mailboxes' })
const { act, busy } = useAct()
const confirm = useConfirm()

const blank = { kind: null as AiServiceKind | null, address: '', key: '', model: '' }
const adding = ref<typeof blank | null>(null)
const changing = ref<{ id: string, name: string, model: string, savedModel: string, inUse: boolean, readsPhotos: boolean, keyEnding: string } | null>(null)
const choices = AI_SERVICE_KINDS.map(value => ({ value, label: AI_SERVICES[value].name }))

const models = ref<string[]>([])
const lookup = ref<{ state: 'idle' | 'busy' } | { state: 'failed', why: string }>({ state: 'idle' })
let latest = 0
/** A list only helps to choose. Without one the name can still be typed. */
async function findModels(load: () => Promise<string[]>): Promise<void> {
  const mine = ++latest
  models.value = []
  lookup.value = { state: 'busy' }
  try {
    const list = await load()
    if (mine === latest) [models.value, lookup.value] = [list, { state: 'idle' }]
  }
  catch (error) {
    if (mine === latest) lookup.value = { state: 'failed', why: problemOf(error) }
  }
}
function reset(): void {
  latest++
  models.value = []
  lookup.value = { state: 'idle' }
  badAddress.value = undefined
}

function pickKind(): void {
  const a = adding.value
  if (!a) return
  reset()
  Object.assign(a, { address: '', key: '', model: a.kind === 'anthropic' ? 'claude-opus-5-6' : '' })
}
const account = (a: typeof blank) => ({ kind: a.kind, address: a.kind === 'other' ? a.address.trim() : null, key: a.key.trim() })
const badAddress = ref<string>()
function lookUp(): void {
  const a = adding.value
  badAddress.value = a?.kind === 'other' && a.address.trim() ? addressProblem(a.address.trim()) ?? undefined : undefined
  if (a?.kind && a.key.trim().length >= 8 && !badAddress.value && (a.kind !== 'other' || a.address.trim())) findModels(() => send<string[]>('/api/settings/ai-services/models', 'POST', account(a)))
}
async function add(): Promise<void> {
  const a = adding.value
  if (a && await act(() => send('/api/settings/ai-services', 'POST', { ...account(a), model: a.model.trim() }), 'AI reading is on')) adding.value = null
}

function open(s: NonNullable<typeof settings.value>['aiServices'][number]): void {
  reset()
  changing.value = { ...s, savedModel: s.model }
  findModels(() => $fetch<string[]>(`/api/settings/ai-services/${s.id}/models`))
}
async function saveModel(): Promise<void> {
  const c = changing.value
  if (c && await act(() => send(`/api/settings/ai-services/${c.id}/model`, 'PUT', { model: c.model.trim() }), 'Saved')) changing.value = null
}
async function use(id: string | null): Promise<void> {
  if (await act(() => send('/api/settings/ai-services/in-use', 'PUT', { id }), id ? 'AI reading is on' : 'AI reading is off')) changing.value = null
}
async function remove(): Promise<void> {
  const c = changing.value
  if (c && await confirm(`Remove ${c.name}?`, 'Its key is deleted from this server.', 'Remove') && await act(() => send(`/api/settings/ai-services/${c.id}`, 'DELETE'), 'Removed')) changing.value = null
}
</script>

<template>
  <section id="ai-reading" class="scroll-mt-6">
    <h2 class="font-medium text-highlighted">AI reading</h2>
    <p v-if="settings?.reader" class="mt-1 text-sm text-muted">
      On. {{ settings.reader.name }} gets a document when you ask for it to be read, and what you write, attach and have recorded for the year when you use Chat.
      <template v-if="mailboxes?.length">It also gets emails that look like payslips, receipts or insurance, to sort them.</template>
      <template v-if="!settings.reader.readsPhotos">This model reads PDFs with text, but not photos or scans.</template>
    </p>
    <p v-else class="mt-1 text-sm text-muted">Optional. An AI service you choose can fill in the shop, date and total for you. Everything else works without it.</p>
    <ul v-if="settings?.aiServices.length" class="mt-2 divide-y divide-default">
      <li v-for="s in settings.aiServices" :key="s.id">
        <button type="button" class="flex min-h-12 w-full items-center justify-between gap-4 py-2 text-left" @click="open(s)">
          <span class="min-w-0"><span class="block wrap-anywhere">{{ s.name }}</span><span class="block text-sm text-muted wrap-anywhere">{{ s.model }}</span></span>
          <span class="shrink-0 text-sm text-muted">{{ s.inUse ? 'In use' : 'Not in use' }}</span>
        </button>
      </li>
    </ul>
    <div class="mt-3 flex flex-wrap gap-2">
      <UButton :label="settings?.aiServices.length ? 'Add another service' : 'Choose a service'" color="neutral" variant="outline" @click="reset(); adding = { ...blank }" />
      <UButton v-if="settings?.reader" label="Turn off" color="neutral" variant="ghost" :loading="busy" @click="use(null)" />
    </div>

    <UModal :open="adding !== null" title="Add an AI service" description="You need an API key from the service, and you pay it for what you use." @update:open="(o: boolean) => { if (!o) adding = null }">
      <template #body>
        <form v-if="adding" class="space-y-4" @submit.prevent="add">
          <UFormField label="Service"><USelect :model-value="adding.kind ?? undefined" :items="choices" placeholder="Choose one" class="w-full" @update:model-value="kind => { if (adding) { adding.kind = kind; pickKind() } }" /></UFormField>
          <template v-if="adding.kind">
            <UFormField v-if="adding.kind === 'other'" label="Web address" help="Any service that offers an OpenAI-compatible API." :error="badAddress">
              <UInput v-model="adding.address" type="url" inputmode="url" placeholder="https://api.example.com/v1" autocomplete="off" class="w-full" required maxlength="300" @change="lookUp" />
            </UFormField>
            <UFormField label="API key" :error="lookup.state === 'failed' ? lookup.why : undefined"><UInput v-model="adding.key" type="password" autocomplete="off" class="w-full" required minlength="8" maxlength="500" @change="lookUp" /></UFormField>
            <ModelField v-model="adding.model" :models="models" :lookup="lookup.state === 'failed' ? { state: 'idle' } : lookup" />
            <p class="text-sm text-muted">Documents you ask it to read, and your chats with the tax details they need, are sent to {{ adding.kind === 'other' ? 'this service' : AI_SERVICES[adding.kind].name }}. <template v-if="mailboxes?.length">So are emails that look like payslips, receipts or insurance. </template>Its own terms decide how long it keeps them. Relio tries it on a made-up receipt first.</p>
            <UButton type="submit" :label="busy ? 'Checking' : 'Check and turn on'" block :loading="busy" />
          </template>
        </form>
      </template>
    </UModal>

    <UModal :open="changing !== null" :title="changing?.name" :description="`Key ending in ${changing?.keyEnding ?? ''}`" @update:open="(o: boolean) => { if (!o) changing = null }">
      <template #body>
        <form v-if="changing" class="space-y-4" @submit.prevent="saveModel">
          <ModelField v-model="changing.model" :models="models" :lookup="lookup" />
          <p v-if="!changing.readsPhotos && changing.model === changing.savedModel" class="text-sm text-muted">This model reads PDFs with text, but not photos or scans.</p>
          <div class="flex flex-wrap gap-2">
            <UButton v-if="changing.model.trim() !== changing.savedModel" type="submit" :label="busy ? 'Checking' : 'Check and save'" :loading="busy" />
            <UButton v-else-if="!changing.inUse" type="button" label="Use this service" :loading="busy" @click="use(changing.id)" />
            <UButton type="button" label="Remove" color="error" variant="ghost" class="ml-auto" @click="remove" />
          </div>
        </form>
      </template>
    </UModal>
  </section>
</template>
