import { Canvas, PDFDocument } from '@napi-rs/canvas'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { aiServices } from '../db/schema'
import { ReadingFailed, listModels, type ServiceModel } from '../server/lib/ai-service'
import { askForProposalsWith, askWith, type Question } from '../server/lib/ask-model'
import { checkModel } from '../server/lib/check-model'
import { SAMPLE_TOTAL } from '../server/lib/sample-receipt'
import { addService, changeModel, listServices, modelsOf, removeService, serviceInUse, useService } from '../server/services/ai-services'
import { addressProblem, aiServiceName, type AiServiceKind } from '../shared/ai-services'
import { emptyTables, testDb } from './db'

const SECRET = 'k'.repeat(44)
const KEY = 'sk-very-secret-value-9876'
const answer = { kind: 'receipt', vendor: 'Klinik Contoh', date: '2026-04-03', total: '128.40', currency: 'MYR', reliefCode: null, premiums: [], pay: null }

interface Sent { url: string, headers: Headers, redirect: RequestInit['redirect'], text: string }
type Reply = (sent: Sent) => Response | Promise<Response>
const json = (body: unknown, status = 200): Response => Response.json(body, { status })

/** Stands in for the network. The reply can look at what was sent. */
function network(reply: Reply): { fetch: typeof fetch, sent: Sent[] } {
  const sent: Sent[] = []
  return {
    sent,
    fetch: async (input, init) => {
      const one = { url: String(input), headers: new Headers(init?.headers), redirect: init?.redirect, text: typeof init?.body === 'string' ? init.body : '' }
      sent.push(one)
      return reply(one)
    },
  }
}

const native = ['anthropic', 'openai', 'google'] as const
const wrap = (kind: AiServiceKind, text: string): unknown => {
  if (kind === 'anthropic') return { type: 'message', id: 'm', model: 'x', role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }
  if (kind === 'openai') return { id: 'r', created_at: 1, model: 'x', output: [{ type: 'message', role: 'assistant', id: 'm', content: [{ type: 'output_text', text, annotations: [] }] }], usage: { input_tokens: 1, output_tokens: 1 } }
  if (kind === 'google') return { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }], usageMetadata: {} }
  return { id: 'c', created: 1, model: 'x', choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }
}
const says = (kind: AiServiceKind, value: unknown): Response => json(wrap(kind, typeof value === 'string' ? value : JSON.stringify(value)))

const MODELS: Partial<Record<AiServiceKind, string>> = { anthropic: 'claude-opus-5-6', google: 'gemini-3-pro' }
const service = (kind: AiServiceKind, over: Partial<ServiceModel> = {}): ServiceModel =>
  ({ kind, address: kind === 'other' ? 'https://ai.example.com/v1' : null, key: KEY, model: MODELS[kind] ?? 'some-model', readsPhotos: true, ...over })

async function pdf(lines: string[]): Promise<Buffer> {
  const doc = new PDFDocument()
  const page = doc.beginPage(595, 842)
  page.font = '14px Helvetica'
  lines.forEach((line, i) => page.fillText(line, 40, 60 + i * 24))
  if (!lines.length) page.fillRect(40, 40, 200, 80)
  doc.endPage()
  return doc.close()
}
const RECEIPT = ['Klinik Contoh Sdn Bhd', 'Date 03/04/2026', 'Total RM 128.40', 'Thank you and get well soon']
const question = async (over: Partial<Question> = {}): Promise<Question> =>
  ({ bytes: await pdf(RECEIPT), mime: 'application/pdf', year: 2026, reliefs: [{ code: 'MEDICAL', name: 'Medical', covers: null }], ...over })
const photo = (): Buffer => new Canvas(8, 8).toBuffer('image/jpeg')
const failureOf = async (run: Promise<unknown>): Promise<ReadingFailed> => {
  const error: unknown = await run.then(() => null, (e: unknown) => e)
  if (!(error instanceof ReadingFailed)) throw new Error('expected a ReadingFailed', { cause: error })
  return error
}

describe('the address of a service', () => {
  it('accepts a public HTTPS address', () => {
    expect(addressProblem('https://api.example.com/v1')).toBeNull()
    expect(addressProblem('https://8.8.8.8/v1')).toBeNull()
  })
  it.each([
    'nonsense', 'http://api.example.com', 'https://localhost', 'https://printer.lan', 'https://127.0.0.1', 'https://10.1.2.3', 'https://100.64.0.9',
    'https://169.254.169.254', 'https://172.16.0.1', 'https://192.168.1.1', 'https://[::1]', 'https://postgres', 'https://a.internal.',
    'https://me:pw@api.example.com', 'https://api.example.com/v1?key=1', 'https://0x7f.1', 'https://2130706433',
  ])('refuses %s', address => expect(addressProblem(address)).not.toBeNull())
  it('names an unknown service by its address', () => {
    expect(aiServiceName('other', 'https://ai.example.com/v1')).toBe('ai.example.com')
    expect(aiServiceName('xai', null)).toBe('xAI Grok')
  })
})

describe('reading with any service', () => {
  it.each(native)('sends the PDF itself to %s and asks for a fixed shape', async (kind) => {
    const net = network(() => says(kind, answer))
    expect(await askWith(service(kind), net)(await question())).toEqual({ ...answer, reference: null, credit: null, addressee: null })
    expect(net.sent).toHaveLength(1)
    expect(net.sent[0]).toMatchObject({ redirect: 'error' })
    expect(net.sent[0]?.text).toContain((await pdf(RECEIPT)).subarray(0, 6).toString('base64').slice(0, 8))
    expect(net.sent[0]?.text).toContain('schema')
  })

  it('asks OpenAI not to keep the document', async () => {
    const net = network(() => says('openai', answer))
    await askWith(service('openai'), net)(await question())
    expect(JSON.parse(net.sent[0]?.text ?? '')).toMatchObject({ store: false })
  })

  it('asks for a second Anthropic model only where the first one allows it', async () => {
    const net = network(() => says('anthropic', answer))
    await askWith(service('anthropic'), net)(await question())
    await askWith(service('anthropic', { model: 'claude-haiku-5-5' }), net)(await question())
    expect(net.sent.map(s => 'fallbacks' in JSON.parse(s.text))).toEqual([true, false])
  })

  it.each([['deepseek', 'https://api.deepseek.com/v1/chat/completions'], ['xai', 'https://api.x.ai/v1/chat/completions'], ['openrouter', 'https://openrouter.ai/api/v1/chat/completions'], ['other', 'https://ai.example.com/v1/chat/completions']] as const)(
    'sends %s the text of a PDF and the shape in words', async (kind, url) => {
      const net = network(() => says(kind, answer))
      expect(await askWith(service(kind), net)(await question())).toEqual({ ...answer, reference: null, credit: null, addressee: null })
      expect(net.sent[0]).toMatchObject({ url, redirect: 'error' })
      expect(net.sent[0]?.headers.get('authorization')).toBe(`Bearer ${KEY}`)
      expect(net.sent[0]?.text).toContain('Total RM 128.40')
      expect(net.sent[0]?.text).toContain('reliefCode')
      expect(net.sent[0]?.text).not.toMatch(/response_format|tool_choice|reasoning_effort/)
    })

  it('finds the answer among thoughts and code fences', async () => {
    const net = network(() => says('deepseek', `<think>maybe {"kind":"other"}</think>\nHere it is:\n\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``))
    expect(await askWith(service('deepseek'), net)(await question())).toEqual({ ...answer, reference: null, credit: null, addressee: null })
  })

  it('accepts an answer without premiums or pay, or with ones it does not know', async () => {
    const { premiums, pay, ...old } = answer
    for (const reply of [old, { ...old, premiums, pay }, { ...old, premiums: null }]) {
      const net = network(() => says('deepseek', reply))
      expect(await askWith(service('deepseek'), net)(await question())).toEqual({ ...answer, reference: null, credit: null, addressee: null })
    }
    const net = network(() => says('deepseek', { ...old, premiums: [{ label: 'Rider', kind: 'hospital', amount: 240 }], pay: { form: 'EA', year: 2025, gross: 72000.5 } }))
    expect(await askWith(service('deepseek'), net)(await question())).toMatchObject({
      premiums: [{ label: 'Rider', kind: 'other', insured: null, amount: '240' }],
      pay: { employer: null, employerTaxNo: null, employerEpfNo: null, form: 'EA', period: null, year: '2025', gross: '72000.5', basic: null, pcb: null, epf: null, socso: null },
    })
  })

  it('takes a tax payment as its own kind, and a kind it does not know as other', async () => {
    for (const [said, kind] of [['tax', 'tax'], ['income', 'income'], ['invoice', 'other'], [null, 'other']] as const) {
      const net = network(() => says('deepseek', { ...answer, kind: said }))
      expect((await askWith(service('deepseek'), net)(await question())).kind).toBe(kind)
    }
    const net = network(() => says('openai', answer))
    await askWith(service('openai'), net)(await question())
    expect(JSON.parse(net.sent[0]?.text ?? '').text.format.schema.properties.kind.enum).toEqual(['receipt', 'income', 'tax', 'transfer', 'other'])
  })

  it('asks for every field, since some services refuse a shape with optional ones', async () => {
    const net = network(() => says('openai', answer))
    await askWith(service('openai'), net)(await question())
    const { schema } = JSON.parse(net.sent[0]?.text ?? '').text.format
    expect(schema.required).toEqual(Object.keys(schema.properties))
    expect(schema.properties.premiums.items.required).toEqual(['label', 'policyNo', 'coverageType', 'kind', 'insured', 'amount'])
  })

  it('names the year it is asking about', async () => {
    const net = network(() => says('deepseek', answer))
    await askWith(service('deepseek'), net)(await question({ year: 2025 }))
    expect(net.sent[0]?.text).toContain('year 2025')
  })

  it('shows a scanned PDF as pictures', async () => {
    const net = network(() => says('xai', answer))
    await askWith(service('xai'), net)(await question({ bytes: await pdf([]) }))
    expect(net.sent[0]?.text).toContain('data:image/jpeg;base64,')
  })

  it('sends a photo as a picture', async () => {
    const net = network(() => says('deepseek', answer))
    await askWith(service('deepseek'), net)(await question({ bytes: photo(), mime: 'image/jpeg' }))
    expect(net.sent[0]?.text).toContain('data:image/jpeg;base64,')
  })

  it.each(['openai', 'deepseek'] as const)('sends nothing to a %s model that cannot see it', async (kind) => {
    const net = network(() => says(kind, answer))
    const ask = askWith(service(kind, { readsPhotos: false }), net)
    expect((await failureOf(ask(await question({ bytes: photo(), mime: 'image/jpeg' })))).message).toMatch(/reads text only/)
    expect((await failureOf(ask(await question({ bytes: await pdf([]) })))).message).toMatch(/reads text only/)
    expect(net.sent).toHaveLength(0)
    expect(await ask(await question())).toEqual({ ...answer, reference: null, credit: null, addressee: null })
    expect(net.sent[0]?.text).toContain('Total RM 128.40')
  })

  it.each([
    [401, {}, 'key'], [403, {}, 'key'], [400, { error: { message: 'API key not valid', status: 'API_KEY_INVALID' } }, 'key'],
    [402, {}, 'credit'], [400, { error: { message: 'Your credit balance is too low' } }, 'credit'], [404, {}, 'model'], [429, {}, 'busy'], [503, {}, 'busy'], [400, {}, 'unreadable'],
  ] as const)('explains status %i without repeating what the service said', async (status, body, reason) => {
    const net = network(() => json({ ...body, note: 'Klinik Contoh' }, status))
    const failed = await failureOf(askWith(service('deepseek'), { ...net, maxRetries: 0 })(await question()))
    expect(failed.reason).toBe(reason)
    expect(failed.message).not.toMatch(/Klinik|balance is|sk-/)
    expect(failed.cause).toBeUndefined()
  })

  it('says when a service cannot be reached', async () => {
    const net = network(() => { throw new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND') }) })
    expect((await failureOf(askWith(service('other'), { ...net, maxRetries: 0 })(await question()))).reason).toBe('unreachable')
  })

  it.each(['I cannot help with that.', '{"kind":"receipt"', { kind: 'banana' }])('refuses an answer in the wrong shape', async (text) => {
    for (const kind of ['deepseek', 'openai'] as const) {
      const net = network(() => says(kind, text))
      expect((await failureOf(askWith(service(kind), net)(await question()))).reason).toBe('unreadable')
    }
  })

  it('compares an official document through either kind of service', async () => {
    const quote = 'The limit is RM3,000'
    const proposals = [{
      action: 'change', code: 'LIFESTYLE', parent: null, wording: [], limits: [{ kind: 'fixed', homeUpTo: null, amount: 3000, quote }], claimants: null,
      conditions: [], checkYourself: [], rates: [], rebates: [], donations: null, offQuote: null,
    }]
    for (const kind of ['google', 'other'] as const) {
      const net = network(() => says(kind, { proposals }))
      expect(await askForProposalsWith(service(kind), net)({ year: 2027, text: quote, rules: '- LIFESTYLE: Lifestyle', about: null })).toEqual(proposals)
      expect(net.sent[0]?.text).toContain('The limit is RM3,000')
    }
  })
})

describe('checking a model before it is saved', () => {
  const sample = { ...answer, total: SAMPLE_TOTAL }
  const hasPhoto = (sent: Sent): boolean => /image\/jpeg/.test(sent.text)

  it('notes that a model reads photos', async () => {
    const net = network(() => says('deepseek', sample))
    expect(await checkModel(service('deepseek'), net)).toEqual({ readsPhotos: true })
    expect(net.sent).toHaveLength(1)
  })
  it.each([400, 404])('falls back to text when photos give a %i', async (status) => {
    const net = network(sent => hasPhoto(sent) ? json({}, status) : says('openrouter', sample))
    expect(await checkModel(service('openrouter'), net)).toEqual({ readsPhotos: false })
  })
  it('does not believe a model that makes the total up', async () => {
    const net = network(sent => says('deepseek', hasPhoto(sent) ? { ...sample, total: '12.00' } : sample))
    expect(await checkModel(service('deepseek'), net)).toEqual({ readsPhotos: false })
  })
  it('stops at a refused key, and at a model that cannot read either', async () => {
    const refused = network(() => json({}, 401))
    expect((await failureOf(checkModel(service('xai'), refused))).reason).toBe('key')
    expect(refused.sent).toHaveLength(1)
    const missing = network(() => json({}, 404))
    expect((await failureOf(checkModel(service('xai'), missing))).reason).toBe('model')
    const wrong = network(() => says('xai', { ...sample, total: '1.00' }))
    expect((await failureOf(checkModel(service('xai'), wrong))).message).toMatch(/sample receipt/)
  })
})

describe('listing models', () => {
  it('signs in the way each service expects', async () => {
    const list = { data: [{ id: 'old', created: 1 }, { id: 'text-embedding-3', created: 9 }, { id: 'new', created: 5 }] }
    const net = network(sent => json(sent.url.includes('google') ? { models: [{ name: 'models/gemini-3-pro', supportedGenerationMethods: ['generateContent'] }, { name: 'models/aqa', supportedGenerationMethods: [] }] } : list))
    expect(await listModels(service('google'), net.fetch)).toEqual(['gemini-3-pro'])
    expect(await listModels(service('deepseek'), net.fetch)).toEqual(['new', 'old'])
    await listModels(service('anthropic'), net.fetch)
    expect(net.sent.map(s => [s.headers.get('x-goog-api-key'), s.headers.get('authorization'), s.headers.get('x-api-key')])).toEqual([[KEY, null, null], [null, `Bearer ${KEY}`, null], [null, null, KEY]])
    expect(net.sent.every(s => s.redirect === 'error' && !s.url.includes(KEY))).toBe(true)
  })
  it('carries on without a list when a service has none, and stops at a refused key', async () => {
    expect(await listModels(service('other'), network(() => json({}, 404)).fetch)).toEqual([])
    expect(await listModels(service('other'), network(() => new Response('<html>')).fetch)).toEqual([])
    expect((await failureOf(listModels(service('other'), network(() => json({}, 401)).fetch))).reason).toBe('key')
  })
})

describe('saved services', () => {
  let db: Db
  beforeAll(async () => { db = await testDb() })
  beforeEach(() => emptyTables(db))
  const check = async () => ({ readsPhotos: true })
  const input = { kind: 'deepseek', address: null, key: KEY, model: 'deepseek-flash' } as const

  it('is off to begin with', async () => {
    expect(await listServices(db)).toEqual([])
    expect(await serviceInUse(db, SECRET)).toBeNull()
  })

  it('stores the key encrypted and shows only its end', async () => {
    await addService(db, SECRET, input, check)
    expect(JSON.stringify(await db.select().from(aiServices))).not.toContain('very-secret')
    const [view] = await listServices(db)
    expect(view).toMatchObject({ name: 'DeepSeek', model: 'deepseek-flash', readsPhotos: true, inUse: true, keyEnding: '9876' })
    expect(JSON.stringify(view)).not.toContain('very-secret')
    expect(await serviceInUse(db, SECRET)).toMatchObject({ kind: 'deepseek', key: KEY })
  })

  it('saves nothing when the check fails', async () => {
    const failing = async () => { throw new ReadingFailed('key') }
    await expect(addService(db, SECRET, input, failing)).rejects.toThrow(ReadingFailed)
    expect(await listServices(db)).toEqual([])
  })

  it('uses one service at a time, and none when turned off', async () => {
    await addService(db, SECRET, input, check)
    await addService(db, SECRET, { ...input, kind: 'xai', model: 'grok' }, check)
    // Found by kind: both can be saved in the same millisecond, so their order is not certain here.
    const saved = await listServices(db)
    const deepseek = saved.find(s => s.kind === 'deepseek')
    expect([deepseek?.inUse, saved.find(s => s.kind === 'xai')?.inUse]).toEqual([false, true])
    await useService(db, deepseek!.id)
    expect((await serviceInUse(db, SECRET))?.kind).toBe('deepseek')
    await useService(db, null)
    expect(await serviceInUse(db, SECRET)).toBeNull()
    expect(await listServices(db)).toHaveLength(2)
    await expect(useService(db, '00000000-0000-4000-8000-000000000000')).rejects.toThrow('no longer exists')
  })

  it('changes the model with the saved key, and checks it again', async () => {
    await addService(db, SECRET, input, check)
    const [row] = await listServices(db)
    await changeModel(db, SECRET, row!.id, 'deepseek-pro', async (asked) => {
      expect(asked).toMatchObject({ key: KEY, model: 'deepseek-pro' })
      return { readsPhotos: false }
    })
    expect(await listServices(db)).toMatchObject([{ model: 'deepseek-pro', readsPhotos: false, inUse: true }])
    expect(await modelsOf(db, SECRET, row!.id, async asked => [asked.key])).toEqual([KEY])
  })

  it('forgets the key when a service is removed', async () => {
    await addService(db, SECRET, input, check)
    await removeService(db, (await listServices(db))[0]!.id)
    expect(await db.select().from(aiServices)).toEqual([])
    expect(await serviceInUse(db, SECRET)).toBeNull()
  })
})
