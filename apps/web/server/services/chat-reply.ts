import { randomUUID } from 'node:crypto'
import { ruleYears } from '@relio/tax-rules'
import { consumeStream, convertToModelMessages, toUIMessageStream, type InferUIMessageChunk, type ModelMessage, type ToolSet } from 'ai'
import type { Db } from '../../db/client'
import type { ChatMessage, ChatMetadata, ChatView, SendMessage } from '../../shared/chat'
import { mailLinkNumbers, withoutMailLinks } from '../../shared/mail-link'
import { converse, replyProblem, type CallOptions, type ServiceModel } from '../lib/ai-service'
import { askWith } from '../lib/ask-model'
import type { WithMail } from '../lib/mail'
import { chatInstructions } from '../lib/chat-instructions'
import { describeError } from '../utils/describe-error'
import type { BackupState } from './backup-status'
import { chatTools } from './chat-tools'
import { chatView, claimsShown, messagesOf, removeChat, reopenQuestion, saveQuestion, saveReply, saysNothing } from './chats'
import { refuse } from './common'
import type { ChatReplyInput } from './job-kinds'
import type { Jobs } from './jobs'
import type { Vault } from './documents'
import { getTaxpayer } from './people'
import { claimChoices } from './year'

const HISTORY = 40
/** For the service only. The person did not write it, so the chat does not show it. */
const TRY_AGAIN: ChatMessage = { id: 'again', role: 'user', parts: [{ type: 'text', text: 'Please try again.' }] }

interface Running { stop: AbortController, shown: Set<string>, /** How it ended, once it has. */ ended?: ChatMetadata }
/** Kept in memory, so a restart leaves no chat waiting for a reply that will never come. */
const running = new Map<string, Running>()

export interface ReplyWith {
  db: Db, vault: Vault, service: ServiceModel, today: string, options?: CallOptions
  /** How the last backup went, for checking a year. */
  backup?: () => Promise<BackupState>
  /** How the person's mailboxes are reached, to fetch an email they point to. */
  withMail?: WithMail
  /** Where a reply is listed while it is written, so that it shows on every page and its end is said to someone who left. */
  jobs?: Pick<Jobs, 'add' | 'settle'>
}

/** The last messages, from one the person sent, so a tool's answer is never without its question. */
const typedIn = (message: ChatMessage): string[] => message.role === 'user' ? message.parts.flatMap(p => p.type === 'text' ? [p.text] : []) : []

/**
 * A link to an email holds a private number of the person's mailbox, so the service is given what stands for it, such as
 * "[email link 1]", whichever page sent the message. The app follows the link itself when the model asks for it by that name.
 */
const withoutLinks = (message: ChatMessage, numbers: ReadonlyMap<string, number>): ChatMessage => message.role !== 'user' ? message
  : { ...message, parts: message.parts.map(p => p.type === 'text' ? { ...p, text: withoutMailLinks(p.text, numbers) } : p) }

async function historyFor(all: ChatMessage[], tools: ToolSet, numbers: ReadonlyMap<string, number>): Promise<ModelMessage[]> {
  const messages = all.map(m => withoutLinks(m, numbers))
  const recent = messages.filter(m => m.role === 'user' || !saysNothing(m)).slice(-HISTORY)
  const first = recent.findIndex(m => m.role === 'user')
  const told = recent.slice(first).map((message): ChatMessage => {
    const files = message.metadata?.documents
    if (!files?.length) return message
    const list = files.map(f => `- ${f.id} ${JSON.stringify(f.fileName)}`).join('\n')
    return { ...message, parts: [{ type: 'text', text: `Files with this message:\n${list}` }, ...message.parts] }
  })
  return convertToModelMessages(told, { tools, ignoreIncompleteToolCalls: true })
}

async function start({ db, vault, service, today, options, backup, withMail }: ReplyWith, chatId: string, { person, year, again }: SendMessage, reply: Running) {
  const { signal } = reply.stop
  const messages = await messagesOf(db, vault.key, chatId)
  for (const id of claimsShown(messages)) reply.shown.add(id)
  // Kept from a failed reply. The new one follows it, and must not be joined to it.
  const answered = again && messages.at(-1)?.role === 'assistant'
  const { name } = await getTaxpayer(db, person)
  const base = options?.fetch ?? fetch
  // Stop must also end the reading of a document.
  const stoppable: typeof fetch = (input, init) => base(input, { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal })
  const numbers = mailLinkNumbers(messages.flatMap(typedIn))
  const asked = messages.findLast(m => m.role === 'user')
  // A message with a link to an email is a request to fetch it, so the first thing the model does is that. Asked again, it is left to choose, in case its service cannot be told what to use.
  const fetchFirst = !!withMail && !again && !!asked && mailLinkNumbers(typedIn(asked)).size > 0
  const tools = chatTools({
    db, vault, today, chatId, personId: person, shown: reply.shown, backup, withMail,
    links: new Map([...numbers].map(([link, n]) => [n, link])),
    ask: askWith(service, { ...options, fetch: stoppable }),
    files: new Map(messages.flatMap(m => m.metadata?.documents ?? []).map(f => [f.id, f.fileName])),
  })
  const stream = converse(service, {
    instructions: chatInstructions({ today, name, year, years: ruleYears(), reliefs: await claimChoices(db, year) }),
    messages: await historyFor(answered ? [...messages, TRY_AGAIN] : messages, tools, numbers), tools, signal,
    ...(fetchFirst && { first: 'fetch_email' as const }),
  }, options)

  let ended: ChatMetadata | undefined
  return toUIMessageStream<typeof tools, ChatMessage>({
    stream, tools,
    sendReasoning: false,
    originalMessages: answered ? messages.slice(0, -1) : messages,
    generateMessageId: randomUUID,
    onError: () => 'This could not be done.',
    messageMetadata: ({ part }) => {
      // What came first is the cause. A failed reply also reports that it finished.
      if (ended) return undefined
      const problem = replyProblem(part)
      if (part.type === 'abort' && signal.aborted) ended = { stopped: true }
      else if (problem) ended = { problem }
      reply.ended = ended
      return ended
    },
    onEnd: async ({ responseMessage }) => {
      try { await saveReply(db, vault.key, chatId, responseMessage) }
      catch (error) { console.warn(`chat: a reply could not be saved\n${describeError(error)}`) }
      release(chatId, reply)
    },
  })
}

const NO_REPLY = 'The reply did not finish. Open the chat and press Try again.'

/** Lists the reply with the other work the server goes on with. A reply is written all the same when this fails. */
async function listReply({ jobs }: ReplyWith, chatId: string, personId: string): Promise<string | null> {
  if (!jobs) return null
  const input: ChatReplyInput = { chatId }
  try { return (await jobs.add('chat-reply', personId, input, { state: 'running', key: chatId })).id }
  catch (error) {
    console.warn(`chat: a reply is not listed\n${describeError(error)}`)
    return null
  }
}

function release(chatId: string, reply: Running): void {
  if (running.get(chatId) === reply) running.delete(chatId)
}

/** Saves the message unless it is there already, then answers it. The reply is finished and saved even if nobody is listening. */
export async function sendMessage(using: ReplyWith, chatId: string, message: SendMessage): Promise<ReadableStream<InferUIMessageChunk<ChatMessage>>> {
  if (running.has(chatId)) throw refuse('A reply is still being written. Wait for it, or stop it.', 409)
  const reply: Running = { stop: new AbortController(), shown: new Set() }
  running.set(chatId, reply)
  try {
    if (message.again) await reopenQuestion(using.db, using.vault.key, chatId, message.person)
    else await saveQuestion(using.db, using.vault.key, chatId, message)
    const chunks = (await start(using, chatId, message, reply)).pipeThrough(new TransformStream({
      // The page drops everything after an error, and would lose the reason in the metadata that follows.
      transform(chunk, controller) { if (chunk.type !== 'error') controller.enqueue(chunk) },
    }))
    const [forPage, kept] = chunks.tee()
    const listed = await listReply(using, chatId, message.person)
    void consumeStream({ stream: kept, onError: error => console.warn(`chat: a reply broke off\n${describeError(error)}`) })
      .finally(() => {
        release(chatId, reply)
        // Stopped by the person, who knows. Anything else is said to whoever is no longer on the page.
        if (listed) void using.jobs?.settle(listed, reply.ended?.stopped ? 'cancelled' : reply.ended?.problem ? 'failed' : 'done', NO_REPLY, !!reply.ended?.stopped).catch(() => {})
      })
    return forPage
  }
  catch (error) {
    release(chatId, reply)
    throw error
  }
}

export const stopReply = (chatId: string): void => running.get(chatId)?.stop.abort()

export const viewChat = (db: Db, key: string, chatId: string): Promise<ChatView> =>
  chatView(db, key, chatId, running.get(chatId)?.shown ?? null)

export async function deleteChat(db: Db, chatId: string): Promise<void> {
  stopReply(chatId)
  await removeChat(db, chatId)
}
