import { useChat } from '@ai-sdk/vue'
import { DefaultChatTransport } from 'ai'
import type { SavedDocument } from '~~/server/services/documents'
import type { ChatMessage, ChatSummary, ChatView, SendMessage } from '~~/shared/chat'

/** One send, from the first upload to the end of the reply. */
interface Job { turn: number, chatId: string, stage: 'uploading' | 'asking' | 'replying', stopped: boolean }

const POLL_MS = 1500
const OFFLINE = 'The server could not be reached. Try again.'
/** Files that reached the server, so sending again does not upload them again. */
const saved = new WeakMap<File, SavedDocument>()

/** The chat in view, what is typed for it, and the reply being written. */
export async function useConversation(scope: Scope) {
  const route = useRoute()
  const request = useRequestFetch()
  const toast = useToast()
  const { act } = useAct()
  const { upload, uploading } = useUpload(scope)
  const personId = computed(() => scope.person.value?.id ?? null)

  const text = useState('chat-text', () => '')
  const files = useState<File[]>('chat-files', () => [])

  const routeId = computed(() => typeof route.query.id === 'string' ? route.query.id : null)
  // The address names a chat only once the server has it.
  const draftId = ref(newId())
  watch(routeId, (id) => { if (!id) draftId.value = newId() }, { flush: 'sync' })
  const chatId = computed(() => routeId.value ?? draftId.value)
  const isNew = computed(() => !routeId.value)
  const startNew = () => navigateTo('/chat')
  watch(personId, (_, before) => { if (before && routeId.value) void startNew() })

  const job = ref<Job | null>(null)
  let turns = 0
  const turn = shallowRef<{ messages: ChatMessage[], /** A failed reply that stays above the new one. */ kept?: ChatMessage, throttle: number, transport?: DefaultChatTransport<ChatMessage> }>({ messages: [], throttle: 60 })
  const chat = useChat<ChatMessage>(turn)
  let left = false
  onScopeDispose(() => { left = true })

  const conversation = useAsyncData('chat', async () => routeId.value ? request<ChatView>(`/api/chats/${routeId.value}`) : null, { watch: [routeId] })
  const past = useAsyncData('chats', async () => personId.value ? request<ChatSummary[]>('/api/chats', { query: { person: personId.value } }) : [], { watch: [personId] })
  const { data, error, refresh } = conversation

  const view = computed(() => data.value?.id === chatId.value ? data.value : null)
  const mine = computed(() => job.value?.chatId === chatId.value ? job.value : null)
  const live = computed(() => mine.value?.stage === 'replying')
  /** Not with the server yet, whichever chat it is for. */
  const sending = computed(() => job.value && job.value.stage !== 'replying' ? job.value : null)
  const messages = computed<ChatMessage[]>(() => {
    if (!live.value) return view.value?.messages ?? []
    const { messages: before, kept } = turn.value
    return kept ? chat.messages.value.toSpliced(before.length, 0, kept) : chat.messages.value
  })
  /** Someone else's window, or this one before a reload, started the reply. */
  const waiting = computed(() => !live.value && !!view.value?.replying)
  const busy = computed(() => live.value || waiting.value || !!sending.value)
  const status = computed(() => {
    if (sending.value?.stage === 'uploading') return uploading.value ? `Adding ${uploading.value}` : 'Adding your files'
    if (sending.value) return 'Sending'
    if (live.value) return workingOn(messages.value)
    return waiting.value ? 'Writing a reply' : null
  })

  if (import.meta.client) {
    watch(waiting, (on, _, onCleanup) => {
      if (!on) return
      const timer = setInterval(() => { void refresh() }, POLL_MS)
      onCleanup(() => clearInterval(timer))
    }, { immediate: true })
    // The reply may have added claims that other data on the page counts.
    watch(waiting, (on, before) => { if (before && !on && view.value) void refreshNuxtData() })
  }

  const isMine = (n: number): boolean => job.value?.turn === n
  const isStopped = (n: number): boolean => left || !isMine(n) || !!job.value?.stopped

  /** The files' ids on the server, or null when one could not be added. */
  async function uploadAll(n: number, all: File[], person: string, year: number): Promise<string[] | null> {
    const ids: string[] = []
    for (const file of all) {
      if (isStopped(n)) return null
      const known = saved.get(file) ?? (await upload([file], person, year))[0]
      if (!known) return null
      saved.set(file, known)
      if (known.personId !== person) {
        const owner = scope.people.value.find(p => p.id === known.personId)?.name ?? 'someone else'
        toast.add({ title: `${file.name} belongs to ${owner}, so it cannot be sent here. Remove it, or switch to ${owner}.`, color: 'error', icon: 'i-lucide-circle-alert', duration: 10_000 })
        return null
      }
      ids.push(known.id)
    }
    return isStopped(n) ? null : ids
  }

  const postStop = (id: string) => send(`/api/chats/${id}/stop`, 'POST')

  async function ask(n: number, id: string, body: SendMessage, documents: { id: string, fileName: string }[], accepted: () => void): Promise<void> {
    let refusal: string | null = OFFLINE
    const transport = new DefaultChatTransport<ChatMessage>({
      prepareSendMessagesRequest: () => ({ api: `/api/chats/${id}/messages`, body }),
      fetch: async (input, init) => {
        const response = await fetch(input, init)
        if (response.ok) {
          refusal = null
          accepted()
          if (job.value?.turn === n) {
            if (job.value.stopped) void postStop(id).catch(() => {})
            job.value = { ...job.value, stage: 'replying' }
          }
          // The person may have opened another chat or page in the meantime.
          if (!left && chatId.value === id && !routeId.value) void navigateTo({ path: '/chat', query: { id } }, { replace: true })
        }
        else if (response.status === 401) {
          refusal = null
          await navigateTo('/login')
        }
        else {
          // A file deleted since it was added has to be added again.
          if (response.status === 404) for (const file of files.value) saved.delete(file)
          const problem: unknown = await response.clone().json().catch(() => null)
          refusal = refusalText(response.status, problem)
        }
        return response
      },
    })
    const before = view.value?.messages ?? []
    const failed = body.again && before.at(-1)?.role === 'assistant' ? before.at(-1) : undefined
    turn.value = {
      messages: failed ? before.slice(0, -1) : before, throttle: 60, transport,
      ...(failed?.parts.some(p => p.type !== 'step-start') && { kept: failed }),
    }
    await nextTick()
    // A reply that breaks off is not lost: the server finishes it, and the refresh below brings it.
    if (body.again) await chat.regenerate()
    else await chat.sendMessage({ text: body.text, ...(documents.length && { metadata: { documents } }) })
    if (refusal) toast.add({ title: refusal, color: 'error', icon: 'i-lucide-circle-alert' })
  }

  /** The box is emptied only once the server has the message. */
  async function submit(words: string, attached: File[], again = false): Promise<void> {
    const person = personId.value
    if (busy.value || !person || (!words && !attached.length && !again) || (!isNew.value && !view.value)) return
    const n = ++turns
    const id = chatId.value
    const year = scope.year.value
    job.value = { turn: n, chatId: id, stage: attached.length ? 'uploading' : 'asking', stopped: false }
    try {
      const documentIds = await uploadAll(n, attached, person, year)
      if (!documentIds || !job.value) return
      job.value = { ...job.value, stage: 'asking' }
      const documents = attached.map((file, i) => ({ id: documentIds[i] ?? '', fileName: file.name }))
      await ask(n, id, { person, year, text: words, documentIds, ...(again && { again }) }, documents, () => {
        const typed = text.value.trimStart()
        if (words && typed.startsWith(words)) text.value = typed.slice(words.length).trimStart()
        files.value = files.value.filter(f => !attached.includes(f))
      })
      if (job.value?.stage === 'replying' || !isMine(n)) await refreshNuxtData()
    }
    finally { if (isMine(n)) job.value = null }
  }

  async function stop(): Promise<void> {
    if (sending.value) job.value = { ...sending.value, stopped: true }
    else await act(() => postStop(chatId.value))
  }

  async function remove(id: string): Promise<void> {
    if (await act(async () => {
      await send(`/api/chats/${id}`, 'DELETE')
      // Leave first, so the refresh does not look for a chat that is gone.
      if (id === chatId.value) await startNew()
    })) toast.add({ title: 'Deleted', color: 'success', icon: 'i-lucide-check', duration: 2500 })
  }

  await Promise.all([conversation, past])
  return {
    chatId, isNew, view, error, reload: refresh, past: past.data, messages, live, busy, status, text, files,
    stopping: computed(() => !!sending.value?.stopped),
    submit: () => submit(text.value.trim(), [...files.value]),
    /** Sends these words and leaves what is typed alone. */
    say: (words: string) => submit(words, []),
    /** The message is already saved, so it is answered again and not posted twice. */
    retry: () => submit('', [], true),
    stop, startNew, remove,
  }
}
export type Conversation = Awaited<ReturnType<typeof useConversation>>
