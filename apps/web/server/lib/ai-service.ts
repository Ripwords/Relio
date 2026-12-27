import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogle } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import {
  APICallError, generateText, isStepCount, Output, RetryError, streamText,
  type FilePart, type ModelMessage, type TextPart, type TextStreamPart, type ToolSet, type PrepareStepFunction,
} from 'ai'
import { z } from 'zod/v4'
import { AI_SERVICES, type AiServiceKind } from '../../shared/ai-services'

// The library would print its warnings, which can name what was sent.
globalThis.AI_SDK_LOG_WARNINGS = false

export interface ServiceModel {
  kind: AiServiceKind
  /** Only for a service the app does not know. */
  address: string | null
  key: string
  model: string
  readsPhotos: boolean
}
export interface CallOptions { fetch?: typeof fetch, maxRetries?: number }
export type Part = TextPart | FilePart

const MESSAGES = {
  key: 'The AI service refused your API key.',
  credit: 'The AI service says this account has no credit left.',
  model: 'The AI service does not offer this model. Choose another.',
  busy: 'The AI service is busy. Try again in a minute.',
  unreachable: 'The AI service could not be reached. Try again later.',
  textOnly: 'The AI model you chose reads text only. For a photo or a scan, choose another model in Settings.',
  unreadable: 'This document could not be read. Fill in the details yourself.',
} as const
type Reason = keyof typeof MESSAGES
/** The cause logged when the service would not answer about a document at all. */
export const REFUSED = 'refused'

/** Where a reading stopped: getting the text, drawing the pages, asking the service, or making sense of its answer. */
export type ReadStage = 'text' | 'pages' | 'ask' | 'answer'
/** For the server's log: the stage, and the class of the error behind it. Never a message, which can quote the document. */
export interface FailedAt { stage: ReadStage, cause: string }

/** What the person sees when reading fails. The service's own message may quote the document, so it is not passed on. */
export class ReadingFailed extends Error {
  readonly at: FailedAt
  constructor(readonly reason: Reason, message: string = MESSAGES[reason], at?: FailedAt) {
    super(message)
    this.at = at ?? { stage: reason === 'textOnly' ? 'text' : reason === 'unreadable' ? 'answer' : 'ask', cause: reason }
  }
}

/** The class of an error and the status the service answered with. */
const causeOf = (error: unknown): string => APICallError.isInstance(error) ? `APICallError ${error.statusCode ?? 'no status'}`
  : error instanceof Error ? error.name : 'unknown'

/** Services disagree on the status for a bad key or an empty account, so some are told apart by their error code. */
function reasonFor(status: number | undefined, body: string): Reason {
  if (/insufficient[_ ](quota|balance|credits?|funds)|credit balance/i.test(body)) return 'credit'
  if (status === 401 || status === 403 || /(incorrect|invalid)[_ ](x-)?api[_ -]key|api[_ ]key[_ ](invalid|not valid)/i.test(body)) return 'key'
  if (status === undefined) return 'unreachable'
  if (status === 402) return 'credit'
  if (status === 404) return 'model'
  return status === 408 || status === 409 || status === 429 || status >= 500 ? 'busy' : 'unreadable'
}

function failure(error: unknown, unreadable: string): ReadingFailed {
  if (error instanceof ReadingFailed) return error
  if (RetryError.isInstance(error)) return failure(error.lastError, unreadable)
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return new ReadingFailed('unreachable', undefined, { stage: 'ask', cause: error.name })
  const reason = APICallError.isInstance(error) ? reasonFor(error.statusCode, error.statusCode === undefined ? '' : error.responseBody ?? '') : 'unreadable'
  const at: FailedAt = { stage: APICallError.isInstance(error) ? 'ask' : 'answer', cause: causeOf(error) }
  return reason === 'unreadable' ? new ReadingFailed(reason, unreadable, at) : new ReadingFailed(reason, undefined, at)
}

const addressOf = (service: Pick<ServiceModel, 'kind' | 'address'>): string => {
  const address = AI_SERVICES[service.kind].address ?? service.address
  if (!address) throw new Error('An AI service without an address')
  return address.replace(/\/+$/, '')
}

/** A redirect could carry the key and the document somewhere else. */
const direct = (base: typeof fetch): typeof fetch => (input, init) => base(input, { ...init, redirect: 'error' })

/** The first three take a PDF as it is and can be held to a fixed shape. The rest only share the chat format. */
export const takesFiles = (kind: AiServiceKind): kind is 'anthropic' | 'openai' | 'google' => kind === 'anthropic' || kind === 'openai' || kind === 'google'

/** The Anthropic models that may hand a refused request to another model. The rest reject the setting. */
const CAN_FALL_BACK = /^claude-(fable-5(-[12])?|mythos-5-[12]|opus-5(-[56])?|sonnet-5-[56])$/

function modelOf(service: ServiceModel, baseFetch: typeof fetch) {
  const { kind, key: apiKey, model } = service
  const settings = { apiKey, baseURL: addressOf(service), fetch: direct(baseFetch) }
  switch (kind) {
    case 'anthropic': return createAnthropic(settings)(model)
    case 'openai': return createOpenAI(settings)(model)
    case 'google': return createGoogle(settings)(model)
    default: return createOpenAICompatible({ ...settings, name: 'compatible' })(model)
  }
}

/** Finds the answer in a reply that may also hold thoughts, a greeting or a code fence. */
function answerIn<T>(reply: string, schema: z.ZodType<T>): T | null {
  const text = reply.replace(/<think>[\s\S]*?<\/think>/g, '')
  const end = text.lastIndexOf('}') + 1
  let start = text.indexOf('{')
  for (let tries = 0; start !== -1 && start < end && tries < 50; tries++) {
    try {
      const found = schema.safeParse(JSON.parse(text.slice(start, end)))
      if (found.success) return found.data
    }
    catch { /* Not the start of the answer. */ }
    start = text.indexOf('{', start + 1)
  }
  return null
}

/** For the services in `takesFiles`. The rest may refuse settings they do not know. */
const knownSettings = ({ kind, model }: ServiceModel) => ({
  reasoning: 'low' as const,
  ...(kind === 'anthropic' && { maxOutputTokens: 16_000 }),
  providerOptions: {
    openai: { store: false },
    ...(CAN_FALL_BACK.test(model) && { anthropic: { fallbacks: 'default' } }),
  },
})

export interface Request<T> {
  schema: z.ZodType<T>
  instructions: string
  parts: Part[]
  timeout: number
  unreadable: string
}

export async function ask<T>(service: ServiceModel, { schema, instructions, parts, timeout, unreadable }: Request<T>, options: CallOptions = {}): Promise<T> {
  const common = {
    model: modelOf(service, options.fetch ?? fetch),
    messages: [{ role: 'user' as const, content: parts }],
    maxRetries: options.maxRetries ?? 2,
    timeout,
  }
  try {
    if (takesFiles(service.kind)) {
      const { output } = await generateText({
        ...common,
        instructions,
        output: Output.object({ schema }),
        ...knownSettings(service),
      })
      return output
    }
    const { text, finishReason } = await generateText({
      ...common,
      instructions: `${instructions}\n\nReply with one JSON object and nothing else. It must match this JSON Schema:\n${JSON.stringify(z.toJSONSchema(schema))}`,
    })
    const answer = finishReason === 'length' || finishReason === 'content-filter' ? null : answerIn(text, schema)
    if (answer === null) throw new ReadingFailed('unreadable', unreadable, { stage: 'answer', cause: finishReason === 'content-filter' ? REFUSED : finishReason === 'length' ? 'cut short' : 'reply not in the shape asked for' })
    return answer
  }
  catch (error) { throw failure(error, unreadable) }
}

const MAX_STEPS = 12
const UNFINISHED = 'The AI service could not finish this reply. Try again.'

export interface Conversation<T extends ToolSet> {
  instructions: string
  messages: ModelMessage[]
  tools: T
  signal: AbortSignal
  /** The tool the reply must start with. After it the model chooses. */
  first?: Extract<keyof T, string>
}

/** Starts a reply that may use tools. It never throws: a failure is the stream's last part. */
export function converse<T extends ToolSet>(service: ServiceModel, { signal, first, ...conversation }: Conversation<T>, options: CallOptions = {}): ReadableStream<TextStreamPart<T>> {
  const prepareStep: PrepareStepFunction<T> | undefined = first ? ({ stepNumber }) => stepNumber === 0 ? { toolChoice: { type: 'tool', toolName: first } } : undefined : undefined
  const { stream } = streamText<T>({
    ...conversation,
    model: modelOf(service, options.fetch ?? fetch),
    stopWhen: isStepCount(MAX_STEPS),
    prepareStep,
    abortSignal: signal,
    maxRetries: options.maxRetries ?? 2,
    // Between them these end a reply whose service went quiet, but not one that is reading a long document.
    timeout: { totalMs: 15 * 60_000, firstChunkMs: 120_000, chunkMs: 60_000 },
    // Without this the library logs the error, which can quote what was sent.
    onError: () => {},
    ...(takesFiles(service.kind) && knownSettings(service)),
  })
  const reader = stream.getReader()
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) controller.close()
        else controller.enqueue(value)
      }
      catch (error) {
        controller.enqueue({ type: 'error', error })
        controller.close()
      }
    },
    cancel: reason => reader.cancel(reason),
  })
}

/** Why a reply ended early, in words for the person. Null when it did not. */
export function replyProblem(part: TextStreamPart<ToolSet>): string | null {
  if (part.type === 'error') return failure(part.error, UNFINISHED).message
  // A reply the person stopped ends the same way, so ask only when they did not.
  if (part.type === 'abort') return MESSAGES.unreachable
  if (part.type !== 'finish') return null
  switch (part.finishReason) {
    case 'length': return 'The reply was too long and was cut short.'
    case 'content-filter': return 'The AI service would not answer this.'
    case 'tool-calls': return 'This took too many steps. Send another message to go on.'
    case 'error': return UNFINISHED
    default: return null
  }
}

const Listed = z.object({ data: z.array(z.object({ id: z.string(), created: z.number().nullish() })) })
const ListedByGoogle = z.object({ models: z.array(z.object({ name: z.string(), supportedGenerationMethods: z.array(z.string()).default([]) })) })
/** Models that cannot answer a question about a document. */
const NOT_FOR_READING = /embed|whisper|tts|transcribe|moderation|dall-e|image|audio|realtime|sora|video|speech/i
const LIST_TIMEOUT = 15_000

/** The models on offer, newest first where the service says. Empty when it has no list, so a name can still be typed. */
export async function listModels(service: Pick<ServiceModel, 'kind' | 'address' | 'key'>, baseFetch: typeof fetch = fetch): Promise<string[]> {
  const { kind, key } = service
  const headers: Record<string, string> = kind === 'google'
    ? { 'x-goog-api-key': key }
    : kind === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : { authorization: `Bearer ${key}` }
  const query = kind === 'google' ? '?pageSize=1000' : kind === 'anthropic' ? '?limit=1000' : ''
  let response: Response
  let body: string
  try {
    response = await direct(baseFetch)(`${addressOf(service)}/models${query}`, { headers, signal: AbortSignal.timeout(LIST_TIMEOUT) })
    body = await response.text()
  }
  catch { throw new ReadingFailed('unreachable') }
  if (!response.ok) {
    if (reasonFor(response.status, body) === 'key') throw new ReadingFailed('key')
    return []
  }
  let value: unknown
  try { value = JSON.parse(body) }
  catch { return [] }
  if (kind === 'google') {
    const models = ListedByGoogle.safeParse(value).data?.models ?? []
    return models.filter(m => m.supportedGenerationMethods.includes('generateContent')).map(m => m.name.replace(/^models\//, '')).filter(id => !NOT_FOR_READING.test(id))
  }
  const models = Listed.safeParse(value).data?.data ?? []
  return models.filter(m => !NOT_FOR_READING.test(m.id)).sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).map(m => m.id)
}
