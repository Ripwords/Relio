<script setup lang="ts">
import type { TakenLineClaim } from '~~/server/services/statements'
import { PAYS_NOTE, PAYS_QUESTION, SAID_CHOICES, type JudgedLine, type LineAction, type Statement } from '~~/shared/statements'

/**
 * What a premium statement has to say beyond the claims it suggested: the one question it may ask, every line that does not count
 * with why and the way out, and how a line was filed where the rules leave a choice. Nothing here counts or can be ticked.
 * The chat, the document and Year all show this, from the same lines.
 */
const { statement, named = false, childAskedAbove = false } = defineProps<{
  /** The page asks for the child once for every statement, so this one does not ask again. */
  childAskedAbove?: boolean
  statement: Statement
  /** Says which document it is, with a way to open it: where more than one can be listed. */
  named?: boolean
}>()
const { act, busy } = useAct()

const answer = (pays: boolean | null) => act(() => send(`/api/documents/${statement.documentId}/pays`, 'PUT', { pays }))
const say = (line: JudgedLine, body: Record<string, unknown>) => act(() => send(`/api/premium-lines/${line.id}`, 'PATCH', body))

interface Group { key: string, reason: string, action: LineAction | null, lines: JudgedLine[] }
/** Lines that do not count for the same reason are said once, with one way out for all of them. */
function grouped(lines: JudgedLine[]): Group[] {
  const groups: Group[] = []
  for (const line of lines) {
    const reason = [line.reason, line.ask].filter(Boolean).join(' ')
    const key = `${reason}|${line.action ?? ''}`
    const group = groups.find(g => g.key === key)
    if (group) group.lines.push(line)
    else groups.push({ key, reason, action: line.action, lines: [line] })
  }
  return groups
}
const wrong = computed(() => grouped(statement.lines.filter(l => l.state === 'wrong')))
const notCounted = computed(() => grouped(statement.lines.filter(l => l.state === 'notCounted')))
/** Lines that have their claim, where how they were filed takes saying: a choice the person can change, or a part that goes under no relief. */
const filed = computed(() => statement.lines.filter(l => l.state === 'suggested' && (l.choices.length || l.reason || l.said)))
const shown = computed(() => statement.pays !== null || wrong.value.length || notCounted.value.length || filed.value.length || last.value)
/** Which policies it is for: two statements from one insurer read the same without it. */
const policies = computed(() => { const all = [...new Set(statement.lines.map(l => l.policyNo).filter(Boolean))]; return all.length ? `${all.length === 1 ? 'Policy' : 'Policies'} ${all.join(', ')}` : '' })
const about = (line: JudgedLine): string => [line.type, line.policyNo ? `Policy ${line.policyNo}` : ''].filter(Boolean).join(' · ')

/** What Remove took, so that it can be put back exactly. Said here, where the lines were. */
const last = ref<{ lineId: string, taken: TakenLineClaim }[]>()
async function remove(lines: JudgedLine[]): Promise<void> {
  const gone: { lineId: string, taken: TakenLineClaim }[] = []
  await act(async () => {
    for (const line of lines) {
      const { taken } = await send<{ taken: TakenLineClaim | null }>(`/api/premium-lines/${line.id}/claim`, 'DELETE')
      if (taken) gone.push({ lineId: line.id, taken })
    }
  })
  if (gone.length) last.value = gone
}
async function undo(): Promise<void> {
  const back = last.value ?? []
  if (await act(async () => { for (const { lineId, taken } of back) await send(`/api/premium-lines/${lineId}/claim`, 'POST', { taken }) }, 'Put back as it was')) last.value = undefined
}
const again = (lines: JudgedLine[]) => act(async () => { for (const line of lines) await send(`/api/premium-lines/${line.id}`, 'PATCH', { again: true }) })
</script>

<template>
  <section v-if="shown" class="space-y-4 text-sm" :aria-label="`Premium statement${statement.vendor ? ' from ' + statement.vendor : ''}`">
    <NuxtLink v-if="named" :to="{ path: '/records', query: { document: statement.documentId } }" class="flex min-h-11 items-center justify-between gap-2 font-medium text-highlighted hover:text-primary">
      <span class="min-w-0 wrap-anywhere">{{ statement.vendor ?? statement.fileName }}<span v-if="policies" class="font-normal text-muted"> · {{ policies }}</span></span>
      <UIcon name="i-lucide-chevron-right" class="size-5 shrink-0 text-muted" />
    </NuxtLink>

    <div v-if="statement.pays === 'ask'" class="space-y-3 rounded-lg border border-warning/30 bg-warning/10 p-4" role="group" :aria-label="PAYS_QUESTION">
      <p class="text-base font-medium text-highlighted">{{ PAYS_QUESTION }}</p>
      <p class="text-muted">Nothing from it is suggested until you answer.</p>
      <div class="flex flex-wrap gap-2">
        <UButton label="Yes, I pay for it" color="neutral" variant="outline" :loading="busy" @click="answer(true)" />
        <UButton label="No, someone else pays" color="neutral" variant="outline" :loading="busy" @click="answer(false)" />
      </div>
    </div>
    <div v-else-if="statement.pays" class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <p class="min-w-0 grow basis-56 text-muted">
        <span class="text-default">{{ statement.pays === 'yes' ? 'Issued to someone else. You said you pay for this policy.' : 'Issued to someone else. You said they pay for this policy, so none of it counts.' }}</span>
        <template v-if="statement.pays === 'yes'">{{ ' ' + PAYS_NOTE }}</template>
      </p>
      <UButton label="Change" color="neutral" variant="outline" :loading="busy" :aria-label="'Change whether you pay for this policy'" @click="answer(null)" />
    </div>

    <div v-if="last" class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/25 bg-success/10 p-4" role="status">
      <p class="min-w-0 text-default">{{ plural(last.length, 'claim') }} removed. Nothing else changed.</p>
      <UButton label="Undo" color="neutral" variant="outline" :loading="busy" @click="undo" />
    </div>

    <div v-for="group in wrong" :key="'w' + group.key" class="space-y-2">
      <h4 class="flex items-start gap-2 font-medium text-warning"><UIcon name="i-lucide-triangle-alert" class="mt-0.5 size-5 shrink-0" /><span class="min-w-0 wrap-anywhere">Confirmed, but cannot count: {{ group.reason }}</span></h4>
      <ul class="divide-y divide-default">
        <li v-for="line in group.lines" :key="line.id" class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-2">
          <span class="wrap-anywhere text-highlighted">{{ line.label }}</span>
          <span v-if="line.countsSen !== null" class="tabular-nums whitespace-nowrap text-highlighted">{{ rm(line.countsSen) }}</span>
          <span v-if="about(line)" class="col-span-full wrap-anywhere text-muted">{{ about(line) }}</span>
        </li>
      </ul>
      <p class="text-muted">You confirmed {{ group.lines.length === 1 ? 'this claim' : 'these claims' }}, so {{ group.lines.length === 1 ? 'it stays' : 'they stay' }} in your estimate until you remove {{ group.lines.length === 1 ? 'it' : 'them' }}. Removing can be undone.</p>
      <UButton :label="group.lines.length === 1 ? 'Remove this claim' : `Remove these ${group.lines.length} claims`" color="neutral" variant="outline" :loading="busy" @click="remove(group.lines)" />
    </div>

    <div v-for="group in notCounted" :key="'n' + group.key" class="space-y-2">
      <h4 class="font-medium text-default wrap-anywhere">Does not count: {{ group.reason }}</h4>
      <ul class="divide-y divide-default">
        <li v-for="line in group.lines" :key="line.id" class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-2">
          <span class="wrap-anywhere text-highlighted">{{ line.label }}</span>
          <span v-if="line.amountSen !== null" class="tabular-nums whitespace-nowrap text-muted">{{ rm(line.amountSen) }}</span>
          <span v-if="about(line)" class="col-span-full wrap-anywhere text-muted">{{ about(line) }}</span>
          <USelect
            v-if="group.action === 'sayCovers'" :model-value="line.said ?? undefined" :items="SAID_CHOICES" placeholder="Choose what it covers" :aria-label="`What ${line.label} covers`"
            class="col-span-full mt-2 w-full sm:w-80" :disabled="busy" @update:model-value="(value: string) => say(line, { said: value })"
          />
        </li>
      </ul>
      <UButton v-if="group.action === 'addChild' && !childAskedAbove" to="/settings#people" label="Add your child" trailing-icon="i-lucide-arrow-right" color="neutral" variant="outline" />
      <UButton v-else-if="group.action === 'suggestAgain'" :label="group.lines.length === 1 ? 'Suggest it again' : `Suggest these ${group.lines.length} again`" color="neutral" variant="outline" :loading="busy" @click="again(group.lines)" />
    </div>

    <div v-for="line in filed" :key="line.id" class="space-y-2">
      <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4">
        <h4 class="font-medium text-default wrap-anywhere">{{ line.label }}</h4>
        <span v-if="line.countsSen !== null && line.amountSen !== null" class="tabular-nums whitespace-nowrap text-muted">{{ line.countsSen < line.amountSen ? `${rm(line.countsSen)} of ${rm(line.amountSen)}` : rm(line.countsSen) }}</span>
        <span v-if="about(line)" class="col-span-full wrap-anywhere text-muted">{{ about(line) }}</span>
      </div>
      <p v-if="line.reason" class="text-muted">{{ line.reason }}</p>
      <UFormField v-if="line.said" label="You said it covers" :ui="{ label: 'font-normal text-default' }">
        <USelect
          :model-value="line.said" :items="SAID_CHOICES" :aria-label="`What ${line.label} covers`" class="w-full sm:w-80" :disabled="busy"
          @update:model-value="(value: string) => say(line, { said: value })"
        />
      </UFormField>
      <URadioGroup
        v-if="line.choices.length" :model-value="line.choices.find(c => c.picked)?.code" :items="line.choices.map(c => ({ label: `${c.label.replace(/\.$/, '')}: ${rm(c.amountSen)}`, value: c.code }))"
        legend="Count it as" :disabled="busy" :aria-label="`How to count ${line.label}`" :ui="{ legend: 'font-normal text-default', fieldset: 'gap-y-2', wrapper: 'min-w-0 wrap-anywhere' }"
        @update:model-value="(value: string) => say(line, { chosen: value })"
      />
    </div>
  </section>
</template>
