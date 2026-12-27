import { randomUUID } from 'node:crypto'
import { ruleYears } from '@relio/tax-rules'
import { consumeStream, convertToModelMessages, toUIMessageStream, type InferUIMessageChunk, type ModelMessage, type ToolSet } from 'ai'
import type { Db } from '../../db/client'
import type { ChatMessage, ChatMetadata, ChatView, SendMessage } from '../../shared/chat'
import { converse, replyProblem, type CallOptions, type ServiceModel } from '../lib/ai-service'
import { askWith } from '../lib/ask-model'
import { chatInstructions } from '../lib/chat-instructions'
import { describeError } from '../utils/describe-error'
import type { BackupState } from './backup-status'
import { chatTools } from './chat-tools'
import { chatView, claimsShown, messagesOf, removeChat, reopenQuestion, saveQuestion, saveReply, saysNothing } from './chats'
import { refuse } from './common'
import type { Vault } from './documents'
import { getTaxpayer } from './people'
import { claimChoices } from './year'

const HISTORY = 40
/** For the service only. The person did not write it, so the chat does not show it. */
const TRY_AGAIN: ChatMessage = { id: 'again', role: 'user', parts: [{ type: 'text', text: 'Please try again.' }] }

interface Running { stop: AbortController, shown: Set<string> }
/** Kept in memory, so a restart leaves no chat waiting for a reply that will never come. */
const running = new Map<string, Running>()

export interface ReplyWith { db: Db, vault: Vault, service: ServiceModel, today: string, options?: CallOptions, /** How the last backup went, for checking a year. */ backup?: () => Promise<BackupState> }

/** The last messages, from one the person sent, so a tool's answer is never without its question. */
async function historyFor(messages: ChatMessage[], tools: ToolSet): Promise<ModelMessage[]> {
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

async function start({ db, vault, service, today, options, backup }: ReplyWith, chatId: string, { person, year, again }: SendMessage, reply: Running) {
  const { signal } = reply.stop
  const messages = await messagesOf(db, vault.key, chatId)
  for (const id of claimsShown(messages)) reply.shown.add(id)
  // Kept from a failed reply. The new one follows it, and must not be joined to it.
  const answered = again && messages.at(-1)?.role === 'assistant'
  const { name } = await getTaxpayer(db, person)
  const base = options?.fetch ?? fetch
  // Stop must also end the reading of a document.
  const stoppable: typeof fetch = (input, init) => base(input, { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal })
  const tools = chatTools({
    db, vault, today, chatId, personId: person, shown: reply.shown, backup,
    ask: askWith(service, { ...options, fetch: stoppable }),
    files: new Map(messages.flatMap(m => m.metadata?.documents ?? []).map(f => [f.id, f.fileName])),
  })
  const stream = converse(service, {
    instructions: chatInstructions({ today, name, year, years: ruleYears(), reliefs: await claimChoices(db, year) }),
    messages: await historyFor(answered ? [...messages, TRY_AGAIN] : messages, tools), tools, signal,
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
      return ended
    },
    onEnd: async ({ responseMessage }) => {
      try { await saveReply(db, vault.key, chatId, responseMessage) }
      catch (error) { console.warn(`chat: a reply could not be saved\n${describeError(error)}`) }
      release(chatId, reply)
    },
  })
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
    void consumeStream({ stream: kept, onError: error => console.warn(`chat: a reply broke off\n${describeError(error)}`) })
      .finally(() => release(chatId, reply))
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
