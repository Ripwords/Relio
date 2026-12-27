<script setup lang="ts">
import { isActive, type JobView } from '~~/shared/jobs'

/**
 * What Relio is going on with, and how what it finished went. Who sees it: someone who pressed a button that takes a while and went
 * on to another page. Their job: know it is still going, and get to what it made in one press. It shows only while there is
 * something to say, and what ended stays until it was seen.
 */
const { place } = defineProps<{ /** Under the header on a wide screen, above the bottom bar on a phone. */ place: 'top' | 'bottom' }>()
const { jobs, cancel, retry, seen, undo } = useJobs()
const { act, busy } = useAct()
const route = useRoute()

/** A reply being written is on screen in its own chat, so it is not said twice there. */
const inItsChat = (job: JobView): boolean => job.about.kind === 'chat-reply' && route.path === '/chat' && route.query.id === job.about.chatId
/** A check that found emails only points at the email page, so on that page it has nothing left to say. */
const atItsEmails = (job: JobView): boolean => (job.about.kind === 'check-mail' || job.about.kind === 'look-through') && route.path === '/emails' && job.state === 'done' && !job.about.problem && job.about.found > 0
const shown = computed(() => jobs.value.filter(job => !inItsChat(job) && !atItsEmails(job)))
watchEffect(() => { for (const job of jobs.value) if ((inItsChat(job) && job.state === 'done') || atItsEmails(job)) void seen(job.id) })

/** What is running comes first, then the newest that ended. */
const rows = computed(() => [...shown.value].sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || b.createdAt.localeCompare(a.createdAt)).map(job => ({ job, says: jobSays(job) })))
/** A phone has room for one line before it is asked for more. */
const FIRST = place === 'bottom' ? 1 : 2
const all = ref(false)
const visible = computed(() => all.value ? rows.value : rows.value.slice(0, FIRST))
watch(() => rows.value.length, (n) => { if (n <= FIRST) all.value = false })

const ICON = { busy: 'i-lucide-loader-circle', ok: 'i-lucide-check', warn: 'i-lucide-circle-alert', bad: 'i-lucide-circle-alert' } as const
const COLOR = { busy: 'text-muted', ok: 'text-success', warn: 'text-warning', bad: 'text-error' } as const

const undoIt = (id: string): Promise<boolean> => act(() => undo(id), 'Back on your email list')

/** A phone's pages end above this, however many lines it takes. */
const bar = useTemplateRef('bar')
let watcher: ResizeObserver | undefined
const setHeight = (px: number): void => { document.documentElement.style.setProperty('--jobs-height', `${px}px`) }
onMounted(() => {
  if (place !== 'bottom') return
  watcher = new ResizeObserver(() => setHeight(bar.value?.offsetHeight ?? 0))
  watch(bar, (el, was) => {
    if (was) watcher?.unobserve(was)
    if (el) watcher?.observe(el)
    else setHeight(0)
  }, { immediate: true })
})
onUnmounted(() => {
  watcher?.disconnect()
  if (place === 'bottom') setHeight(0)
})
</script>

<template>
  <aside
    v-if="rows.length" ref="bar" aria-label="What Relio is doing"
    :class="place === 'top' ? 'hidden border-t border-default sm:block' : 'fixed inset-x-0 bottom-(--nav-base) z-20 border-t border-default bg-default sm:hidden'"
  >
    <ul class="page-width divide-y divide-default">
      <li v-for="{ job, says } in visible" :key="job.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5" :role="says.tone === 'busy' ? 'status' : undefined">
        <div class="flex min-w-0 grow basis-56 items-start gap-2 py-1">
          <UIcon :name="ICON[says.tone]" class="mt-0.5 size-5 shrink-0" :class="[COLOR[says.tone], { 'animate-spin': says.tone === 'busy' }]" />
          <div class="min-w-0">
            <p class="text-sm text-highlighted wrap-anywhere">{{ says.text }}</p>
            <p v-if="says.detail" class="text-sm text-muted wrap-anywhere">{{ says.detail }}</p>
          </div>
        </div>
        <div class="ml-auto flex shrink-0 items-center gap-1">
          <UButton v-if="says.stop" label="Stop" color="neutral" variant="ghost" @click="act(() => cancel(job.id))" />
          <UButton v-if="says.fix === 'retry'" label="Try again" color="neutral" variant="outline" :disabled="busy" @click="act(() => retry(job.id))" />
          <UButton v-else-if="says.fix" :label="says.fix.label" :to="says.fix.to" color="neutral" variant="outline" @click="seen(job.id)" />
          <UButton v-if="says.see" :label="says.see.label" :to="says.see.to" color="neutral" variant="outline" @click="seen(job.id)" />
          <UButton v-if="says.undo" label="Undo" color="neutral" variant="ghost" :disabled="busy" @click="undoIt(job.id)" />
          <UButton v-if="says.tone !== 'busy'" icon="i-lucide-x" color="neutral" variant="ghost" aria-label="Dismiss" @click="seen(job.id)" />
        </div>
      </li>
      <li v-if="rows.length > FIRST" class="flex py-1">
        <UButton :label="all ? 'Show fewer' : `Show ${rows.length - FIRST} more`" color="neutral" variant="ghost" class="-ml-2.5" @click="all = !all" />
      </li>
    </ul>
  </aside>
</template>
