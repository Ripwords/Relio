<script setup lang="ts">
import { isGoogle, usualHost, yearLine, type MailProblem } from '~~/shared/mail'

const { people, person } = await useScope()
const { data: settings } = await useFetch('/api/settings', { key: 'settings' })
const { data: mailboxes, refresh } = await useFetch('/api/mailboxes', { key: 'mailboxes' })
const { data: earlier, refresh: refreshEarlier } = await useFetch('/api/mail-years', { key: 'mail-years' })
const { act, busy } = useAct()
const confirm = useConfirm()

interface Adding { personId: string, address: string, host: string, password: string, again: boolean }
const adding = ref<Adding | null>(null)
const openId = ref<string | null>(null)
const opened = computed(() => mailboxes.value?.find(m => m.id === openId.value))
/** The server follows the address until someone types their own. */
let typedHost = false

const PROBLEMS: Record<MailProblem, string> = {
  signIn: 'Relio can no longer sign in. Enter the password again.',
  unreachable: 'The mail server could not be reached. Relio tries again every hour.',
  ai: 'The AI service stopped part way. Relio goes on within the hour.',
  failed: 'The last check did not finish. Relio tries again every hour.',
}
const when = new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur' })
const stateOf = (m: { checking: boolean, problem: MailProblem | null, checkedAt: string | null }): string =>
  m.checking ? 'Checking now' : m.problem ? PROBLEMS[m.problem] : m.checkedAt ? `Checked ${when.format(new Date(m.checkedAt))}` : 'Not checked yet'

function start(): void {
  if (!person.value) return
  typedHost = false
  adding.value = { personId: person.value.id, address: '', host: '', password: '', again: false }
}
function signInAgain(id = openId.value): void {
  const m = mailboxes.value?.find(box => box.id === id)
  if (!m) return
  typedHost = true
  openId.value = null
  adding.value = { personId: m.personId, address: m.address, host: m.host, password: '', again: true }
}
function addressTyped(): void {
  if (adding.value && !typedHost) adding.value.host = usualHost(adding.value.address)
}
async function connect(): Promise<void> {
  const a = adding.value
  if (!a) return
  const password = isGoogle(a.host) ? a.password.replace(/\s/g, '') : a.password
  if (await act(() => send('/api/mailboxes', 'POST', { personId: a.personId, address: a.address.trim(), host: a.host.trim(), password }), 'Connected')) adding.value = null
}
async function remove(): Promise<void> {
  const m = opened.value
  if (m && await confirm(`Disconnect ${m.address}?`, 'Its password and the emails still waiting are deleted from Relio. What you kept stays, and the mailbox itself is not changed.', 'Disconnect')
    && await act(() => send(`/api/mailboxes/${m.id}`, 'DELETE'), 'Disconnected')) openId.value = null
}

const picked = ref<number>()
/** The newest year on offer, until another is chosen. A year that was just started is no longer one. */
const year = computed({
  get: () => earlier.value?.choices.find(y => y === picked.value) ?? earlier.value?.choices[0],
  set: (value) => { picked.value = value },
})
async function lookThrough(): Promise<void> {
  const chosen = year.value
  if (chosen !== undefined) await act(() => send('/api/mail-years', 'POST', { year: chosen }), `Looking through ${chosen}`)
}

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  timer = setInterval(() => {
    if (!mailboxes.value?.some(m => m.checking)) return
    void refresh()
    void refreshEarlier()
  }, 4000)
})
onUnmounted(() => clearInterval(timer))
</script>

<template>
  <section id="email" class="scroll-mt-6">
    <h2 class="font-medium text-highlighted">Email</h2>
    <p class="mt-1 text-sm text-muted">Relio can look through your email every hour for payslips, receipts and insurance statements, then ask which to keep. It never changes, sends or deletes an email.</p>
    <ul v-if="mailboxes?.length" class="mt-2 divide-y divide-default">
      <li v-for="m in mailboxes" :key="m.id">
        <button type="button" class="flex min-h-12 w-full items-center justify-between gap-4 py-2 text-left" @click="openId = m.id">
          <span class="min-w-0">
            <span class="block wrap-anywhere">{{ m.address }}</span>
            <span class="block text-sm" :class="m.problem && !m.checking ? 'text-warning' : 'text-muted'">{{ stateOf(m) }}</span>
          </span>
          <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-dimmed" />
        </button>
      </li>
    </ul>
    <UButton :label="mailboxes?.length ? 'Connect another mailbox' : 'Connect a mailbox'" color="neutral" variant="outline" class="mt-3" @click="start" />

    <div v-if="mailboxes?.length && earlier && (earlier.choices.length || earlier.running.length || earlier.looked.length)" class="mt-5 space-y-2">
      <form v-if="year !== undefined" class="space-y-2" @submit.prevent="lookThrough">
        <!-- The label sits over both, or its width would push the button away from the list. -->
        <UFormField v-if="earlier.choices.length > 1" label="Look through another year">
          <div class="flex flex-wrap gap-2">
            <USelect v-model="year" :items="earlier.choices.map(y => ({ label: String(y), value: y }))" class="w-28" />
            <UButton type="submit" :label="`Look through ${year}`" color="neutral" variant="outline" :loading="busy" />
          </div>
        </UFormField>
        <UButton v-else type="submit" :label="`Look through ${year}`" color="neutral" variant="outline" :loading="busy" />
        <p class="text-sm text-muted">
          {{ mailboxes.length > 1 ? 'In every mailbox, a part with each hourly check.' : 'A part with each hourly check.' }}
          <template v-if="settings?.reader">Each email that looks like a payslip, receipt or statement is sent to {{ settings.reader.name }} to sort.</template>
        </p>
      </form>
      <ul v-if="earlier.running.length || earlier.looked.length" class="text-sm text-muted" aria-label="Years looked through">
        <li v-for="r in earlier.running" :key="r.year">{{ yearLine(r) }}</li>
        <li v-if="earlier.looked.length">{{ earlier.looked.join(', ') }}: looked through</li>
      </ul>
      <!-- The mailbox above already says what is wrong. Here is only what gets its years going again. -->
      <div v-for="m in earlier.stuck.filter(box => box.problem === 'signIn')" :key="m.id" class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p class="min-w-0 text-sm text-warning wrap-anywhere">Waiting for {{ m.address }}</p>
        <UButton label="Enter the password" color="neutral" variant="outline" class="shrink-0" @click="signInAgain(m.id)" />
      </div>
      <NuxtLink v-if="earlier.running.length || earlier.looked.length" to="/emails" class="inline-flex min-h-11 items-center gap-1 text-sm text-primary">See what was found <UIcon name="i-lucide-arrow-right" class="size-4" /></NuxtLink>
    </div>

    <UModal :open="adding !== null" :title="adding?.again ? 'Sign in again' : 'Connect a mailbox'" :description="adding?.again ? adding.address : 'For any mailbox that allows IMAP.'" @update:open="(o: boolean) => { if (!o) adding = null }">
      <template #body>
        <form v-if="adding" class="space-y-4" @submit.prevent="connect">
          <UFormField v-if="people.length > 1 && !adding.again" label="Whose is it?"><USelect v-model="adding.personId" :items="people.map(p => ({ label: p.name, value: p.id }))" class="w-full" /></UFormField>
          <UFormField v-if="!adding.again" label="Email address"><UInput v-model="adding.address" type="email" autocomplete="off" class="w-full" required maxlength="254" @update:model-value="addressTyped" /></UFormField>
          <template v-if="adding.host">
            <UFormField label="Mail server"><UInput v-model="adding.host" autocomplete="off" autocapitalize="off" spellcheck="false" class="w-full" required maxlength="253" @update:model-value="typedHost = true" /></UFormField>
            <UFormField :label="isGoogle(adding.host) ? 'App password' : 'Password'"><SecretInput v-model="adding.password" class="w-full" required maxlength="500" /></UFormField>
            <p v-if="isGoogle(adding.host)" class="text-sm text-muted">
              Google needs a password made just for Relio, not your usual one. Turn on 2-Step Verification, then
              <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener" class="text-primary underline">make an app password</a> and paste it here.
            </p>
          </template>
          <p v-if="!adding.again" class="text-sm text-muted">
            Relio goes back to 1 January of this year. <template v-if="settings?.reader">Only emails that look like payslips, receipts or insurance are sent to {{ settings.reader.name }} to sort. The rest never leave your server.</template>
            <template v-else>Emails are sorted on your server by the words in them. With AI reading on, fewer wrong ones are shown.</template>
            If this is a work address, check that your employer allows it.
          </p>
          <UButton type="submit" :label="busy ? 'Signing in' : 'Connect'" block :loading="busy" />
        </form>
      </template>
    </UModal>

    <UModal :open="opened !== undefined" :title="opened?.address" :description="opened && stateOf(opened)" @update:open="(o: boolean) => { if (!o) openId = null }">
      <template #body>
        <div v-if="opened" class="space-y-5">
          <section v-if="opened.skipped.length">
            <h3 class="text-sm font-medium text-highlighted">Senders you skip</h3>
            <ul class="divide-y divide-default">
              <li v-for="s in opened.skipped" :key="s.id" class="flex items-center justify-between gap-3 py-2">
                <span class="min-w-0 wrap-anywhere">{{ s.sender }}</span>
                <UButton label="Show again" color="neutral" variant="ghost" class="shrink-0" @click="act(() => send(`/api/mail-skips/${s.id}`, 'DELETE'), 'New emails from them are shown again')" />
              </li>
            </ul>
          </section>
          <div class="flex flex-wrap gap-2">
            <UButton v-if="opened.problem === 'signIn'" label="Enter the password" @click="signInAgain()" />
            <UButton v-else :label="opened.checking ? 'Checking' : 'Check now'" :loading="opened.checking || busy" @click="act(() => send(`/api/mailboxes/${opened!.id}/check`, 'POST'))" />
            <UButton label="Disconnect" color="error" variant="ghost" class="ml-auto" @click="remove" />
          </div>
        </div>
      </template>
    </UModal>
  </section>
</template>
