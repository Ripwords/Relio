import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from '@napi-rs/canvas'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '../db/client'
import { chatMessages, chats, claims, people } from '../db/schema'
import type { ServiceModel } from '../server/lib/ai-service'
import { deleteChat, sendMessage, stopReply, viewChat } from '../server/services/chat-reply'
import { listChats } from '../server/services/chats'
import { saveDocument, type Vault } from '../server/services/documents'
import { jobKinds } from '../server/services/job-kinds'
import { createJobs, type Jobs } from '../server/services/jobs'
import { confirmClaim } from '../server/services/claims'
import { addSource } from '../server/services/income'
import { addTaxpayer } from '../server/services/people'
import { claimChoices, yearView } from '../server/services/year'
import { zSendMessage } from '../server/utils/chat-input'
import type { ChatMessage } from '../shared/chat'
import { emptyTables, RM, testDb } from './db'

const service: ServiceModel = { kind: 'other', address: 'https://ai.example.com/v1', key: 'sk-very-secret', model: 'some-model', readsPhotos: true }

type Delta = { content?: string, tool_calls?: object[] }
const line = (delta: Delta, finish: string | null = null): string =>
  `data: ${JSON.stringify({ id: 'c', created: 1, model: 'x', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
const uses = (name: string, input: object): string[] =>
  [line({ tool_calls: [{ index: 0, id: randomUUID(), type: 'function', function: { name, arguments: JSON.stringify(input) } }] }), line({}, 'tool_calls')]
const says = (...words: string[]): string[] => [...words.map(content => line({ content })), line({}, 'stop')]

interface Sent { messages: { role: string, content: unknown }[], stream?: boolean, tools?: unknown[], raw: string, redirect?: string }

describe('chat replies', () => {
  let db: Db
  let root: string
  let vault: Vault
  let aina: string
  let chat: string
  let sent: Sent[]
  /** One entry for each call to the service: what it streams, and whether it then hangs. */
  let turns: (string[] | { then: 'hang', lines: string[] } | Response)[]

  const network: typeof fetch = async (_, init) => {
    const raw = String(init?.body)
    sent.push({ ...JSON.parse(raw) as Sent, raw, redirect: init?.redirect })
    const turn = turns.shift() ?? says('Done.')
    if (turn instanceof Response) return turn
    const hangs = !Array.isArray(turn)
    const lines = hangs ? turn.lines : turn
    return new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (const text of lines) controller.enqueue(new TextEncoder().encode(text))
        if (!hangs) controller.close()
        else init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason))
      },
    }), { headers: { 'content-type': 'text/event-stream' } })
  }
  const using = () => ({ db, vault, service, today: '2026-12-25', options: { fetch: network, maxRetries: 0 } })
  const send = (text: string, over: { person?: string, documentIds?: string[], year?: number } = {}) =>
    sendMessage(using(), chat, { person: aina, year: 2026, text, documentIds: [], ...over })
  const all = async (stream: ReadableStream<unknown>): Promise<string> => {
    const chunks: unknown[] = []
    for await (const chunk of stream) chunks.push(chunk)
    return JSON.stringify(chunks)
  }
  const view = () => viewChat(db, vault.key, chat)
  const textOf = (message?: ChatMessage): string => message?.parts.map(p => (p.type === 'text' ? p.text : '')).join('') ?? ''
  const settled = () => vi.waitFor(async () => expect((await view()).replying).toBe(false))
  /** Where replies are listed with the other work the server goes on with. Nothing here reaches a mailbox or a service. */
  const listing = (): Jobs => createJobs(db, vault.key, jobKinds(db, {
    vault, today: () => '2026-12-25', wait: async () => {}, service: async () => null, authorize: async () => {}, backupRun: async () => {}, backupTest: async () => null,
    withMail: () => Promise.reject(new Error('no mail here')), ask: () => () => Promise.reject(new Error('not asked')), judge: () => () => Promise.reject(new Error('not asked')), proposals: () => async () => [],
  }))

  beforeAll(async () => {
    db = await testDb()
    root = await mkdtemp(join(tmpdir(), 'relio-reply-'))
    vault = { dir: join(root, 'documents'), key: 'k'.repeat(32), backupRunningFile: join(root, 'running') }
  })
  beforeEach(async () => {
    await emptyTables(db)
    aina = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
    chat = randomUUID()
    sent = []
    turns = []
  })
  afterAll(() => rm(root, { recursive: true, force: true }))

  it('answers, and keeps both messages encrypted under a title from the first', async () => {
    turns = [says('Hello ', 'Aina.')]
    await all(await send('I bought  a laptop'))
    const { messages, replying } = await view()
    expect(messages.map(m => [m.role, textOf(m)])).toEqual([['user', 'I bought  a laptop'], ['assistant', 'Hello Aina.']])
    expect(replying).toBe(false)
    expect(await listChats(db, vault.key, aina)).toMatchObject([{ id: chat, title: 'I bought a laptop' }])
    const stored = JSON.stringify([await db.select().from(chats), await db.select().from(chatMessages)])
    expect(stored).not.toMatch(/laptop|Hello/)
  })

  it('sends the rules of the year and refuses redirects', async () => {
    await all(await send('Hi'))
    expect(sent[0]?.redirect).toBe('error')
    expect(sent[0]?.messages[0]).toMatchObject({ role: 'system' })
    for (const words of ['2026-12-25', 'Aina', (await claimChoices(db, 2026))[0]!.code]) expect(sent[0]?.raw).toContain(words)
    expect(sent[0]?.tools).toHaveLength(10)
  })

  it.each<[ServiceModel['kind'], string, string]>([
    ['openai', 'gpt-x', '"store":false'], ['anthropic', 'claude-opus-5-6', '"max_tokens":16000'], ['google', 'gemini-x', '"functionDeclarations"'],
  ])('asks %s with its own settings', async (kind, model, setting) => {
    turns = [Response.json({}, { status: 500 })]
    await all(await sendMessage({ ...using(), service: { ...service, kind, model, address: null } }, chat, { person: aina, year: 2026, text: 'Hi', documentIds: [] }))
    expect(sent).toHaveLength(1)
    expect(sent[0]?.raw).toContain(setting)
    expect(sent[0]?.raw).toContain('suggest_premiums')
    expect((await view()).messages[1]?.metadata?.problem).toBeTruthy()
  })

  it('saves the message before it asks, even when the service refuses, and never shows the service’s words', async () => {
    turns = [Response.json({ error: { message: 'Bad key for: my private receipt' } }, { status: 401 })]
    const stream = await send('My private receipt')
    expect((await view()).messages).toHaveLength(1)
    const chunks = await all(stream)
    expect(chunks).not.toContain('private receipt')
    expect(chunks).not.toContain('"type":"error"')
    expect(chunks).toContain('refused your API key')
    expect((await view()).messages[1]?.metadata).toEqual({ problem: 'The AI service refused your API key.' })
  })

  it('keeps what was written when the service breaks off', async () => {
    turns = [[line({ content: 'Half an ' }), 'data: {"error":{"message":"secret detail"}}\n\n']]
    expect(await all(await send('Hi'))).not.toContain('secret detail')
    const [, reply] = (await view()).messages
    expect(textOf(reply)).toBe('Half an ')
    expect(reply?.metadata?.problem).toBeTruthy()
  })

  it('finishes and saves when the page goes away', async () => {
    turns = [says('One ', 'two ', 'three.')]
    await (await send('Hi')).cancel()
    await settled()
    expect(textOf((await view()).messages[1])).toBe('One two three.')
  })

  it('finishes a reply that uses tools after the page has gone, does what it did once, and says so to whoever comes back', async () => {
    const { code } = (await claimChoices(db, 2026)).find(r => r.claimants === null)!
    const jobs = listing()
    turns = [uses('suggest_claims', { year: 2026, claims: [{ code, amount: '99.90', label: 'Novel' }] }), says('Please check the card.')]
    // The page is closed before it has read a single word of the reply.
    await (await sendMessage({ ...using(), jobs }, chat, { person: aina, year: 2026, text: 'I bought a novel for RM99.90', documentIds: [] })).cancel()
    expect(await jobs.list()).toMatchObject([{ kind: 'chat-reply', about: { chatId: chat } }])
    await settled()
    const { messages, claims: states } = await view()
    expect(messages.map(m => m.role)).toEqual(['user', 'assistant'])
    expect(textOf(messages[1])).toBe('Please check the card.')
    expect(states).toMatchObject([{ year: 2026, code, amountSen: 9990, status: 'suggested' }])
    expect(await db.select().from(claims)).toHaveLength(1)
    expect(sent).toHaveLength(2)
    await vi.waitFor(async () => expect(await jobs.list()).toMatchObject([{ kind: 'chat-reply', state: 'done', personId: aina }]))
    // Coming back and opening the chat asks the service nothing more, and the reply cannot be asked for a second time.
    await view()
    await expect(sendMessage({ ...using(), jobs }, chat, { person: aina, year: 2026, text: '', documentIds: [], again: true })).rejects.toMatchObject({ statusCode: 409 })
    expect(await db.select().from(claims)).toHaveLength(1)
    expect(sent).toHaveLength(2)
  })

  it('says that no reply came when the server restarted while one was being written', async () => {
    const before = listing()
    await before.add('chat-reply', aina, { chatId: chat }, { state: 'running', key: chat })
    const after = listing()
    expect(await after.recover()).toEqual({ resumed: 0, failed: 1 })
    expect(await after.list()).toMatchObject([{ kind: 'chat-reply', state: 'failed', error: { class: 'restarted', message: 'Relio restarted while it was replying. Open the chat and press Try again.' } }])
  })

  it('does not list a reply the person stopped themselves', async () => {
    const jobs = listing()
    turns = [{ then: 'hang', lines: [line({ content: 'Let me ' })] }]
    const stream = await sendMessage({ ...using(), jobs }, chat, { person: aina, year: 2026, text: 'Hi', documentIds: [] })
    stopReply(chat)
    await all(stream)
    await settled()
    await vi.waitFor(async () => expect(await jobs.list()).toEqual([]))
  })

  it('stops, keeps the start, and answers the next message', async () => {
    turns = [{ then: 'hang', lines: [line({ content: 'I was say' })] }]
    const stream = all(await send('Hi'))
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    expect((await view()).replying).toBe(true)
    await expect(send('Again')).rejects.toMatchObject({ statusCode: 409 })
    await new Promise(resolve => setTimeout(resolve, 50))
    stopReply(chat)
    expect(await stream).toContain('"stopped":true')
    const { messages, replying } = await view()
    expect([replying, textOf(messages[1]), messages[1]?.metadata]).toEqual([false, 'I was say', { stopped: true }])
    turns = [says('Yes.')]
    await all(await send('Go on'))
    expect(textOf((await view()).messages.at(-1))).toBe('Yes.')
  })

  it('leaves no unanswered tool call behind when stopped while reading a file', async () => {
    const doc = new PDFDocument()
    doc.beginPage(595, 842).fillText('Contoh Assurance statement for the year 2026', 40, 60)
    doc.endPage()
    const { id } = await saveDocument(db, vault, { personId: aina, year: 2026, fileName: 'statement.pdf', bytes: doc.close() })
    turns = [uses('read_document', { documentId: id }), { then: 'hang', lines: [] }]
    const stream = all(await send('', { documentIds: [id] }))
    await vi.waitFor(() => expect(sent).toHaveLength(2))
    stopReply(chat)
    await stream
    const { messages } = await view()
    expect(messages[0]).toMatchObject({ parts: [], metadata: { documents: [{ id, fileName: 'statement.pdf' }] } })
    expect(messages[1]?.metadata).toEqual({ stopped: true })
    expect(sent[0]?.raw).toContain(id)
    await all(await send('Try again'))
    const roles = sent.at(-1)!.messages.map(m => m.role)
    expect(roles.filter(r => r === 'tool').length).toBe(sent.at(-1)!.raw.split('"tool_calls"').length - 1)
    expect((await view()).messages.at(-1)?.metadata?.problem).toBeUndefined()
  })

  it('uses tools, and shows the claims as they are now', async () => {
    const { code } = (await claimChoices(db, 2026)).find(r => r.claimants === null)!
    turns = [uses('suggest_claims', { year: 2026, claims: [{ code, amount: '99.90', label: 'Novel' }] }), says('Please check the card.')]
    await all(await send('I bought a novel for RM99.90'))
    const { claims: states } = await view()
    expect(states).toMatchObject([{ year: 2026, code, amountSen: 9990, status: 'suggested' }])
    expect(sent[1]?.messages.at(-1)).toMatchObject({ role: 'tool' })
    // The whole exchange is sent again with the next message.
    await all(await send('Thanks'))
    expect(sent[2]?.messages.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'assistant', 'user'])
    await db.delete(claims)
    expect((await view()).claims).toEqual([])
  })

  it('stops after twelve steps and says so', async () => {
    turns = Array.from({ length: 20 }, () => uses('look_at_year', { year: 2026 }))
    await all(await send('Hi'))
    expect(sent).toHaveLength(12)
    expect((await view()).messages[1]?.metadata?.problem).toMatch(/too many steps/)
  })

  it('sends the last forty messages, starting with one from the person', async () => {
    for (let i = 0; i < 25; i++) await all(await send(`Message ${i}`))
    const roles = sent.at(-1)!.messages.slice(1).map(m => m.role)
    expect(roles).toHaveLength(39)
    expect(roles[0]).toBe('user')
    expect(sent.at(-1)!.raw).not.toContain('Message 4"')
  })

  it('keeps one person’s conversation and files from another', async () => {
    const other = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1988-05-01', gender: 'male' })).id
    const { id } = await saveDocument(db, vault, { personId: other, year: 2026, fileName: 'a.pdf', bytes: Buffer.from('%PDF-1.4 theirs') })
    await expect(send('Hi', { documentIds: [id] })).rejects.toMatchObject({ statusCode: 404 })
    await expect(send('Hi', { year: 2010 })).rejects.toThrow('no rules for 2010')
    expect(await db.select().from(chats)).toHaveLength(0)
    // A refused message does not leave the chat waiting.
    await all(await send('Hi'))
    await expect(send('Hi', { person: other })).rejects.toMatchObject({ statusCode: 409 })
    expect((await view()).messages).toHaveLength(2)
    expect(await listChats(db, vault.key, other)).toEqual([])
  })

  it('deletes a conversation while it is being answered', async () => {
    turns = [{ then: 'hang', lines: [line({ content: 'Hm' })] }]
    const stream = all(await send('Hi'))
    await deleteChat(db, chat)
    await stream
    expect(await db.select().from(chatMessages)).toHaveLength(0)
    await expect(view()).rejects.toMatchObject({ statusCode: 404 })
  })

  it('goes with the person', async () => {
    await all(await send('Hi'))
    await db.delete(people)
    expect(await db.select().from(chatMessages)).toHaveLength(0)
  })

  describe('trying again', () => {
    const again = (person = aina) => sendMessage(using(), chat, { person, year: 2026, text: '', documentIds: [], again: true })
    const fails = () => Response.json({}, { status: 500 })

    it('answers the same message, in place of a reply that said nothing', async () => {
      turns = [fails(), says('Here you are.')]
      await all(await send('Hi'))
      await all(await again())
      expect((await view()).messages.map(textOf)).toEqual(['Hi', 'Here you are.'])
      expect(sent[1]?.messages.map(m => m.role)).toEqual(['system', 'user'])
    })

    it('keeps a failed reply that got somewhere, and does not join the new one to it', async () => {
      turns = [[line({ content: 'Half' }), 'data: {"error":{"message":"x"}}\n\n'], says('Whole.')]
      await all(await send('Hi'))
      const failed = (await view()).messages[1]!
      const chunks = await all(await again())
      expect(chunks).not.toContain(failed.id)
      const { messages } = await view()
      expect(messages.map(textOf)).toEqual(['Hi', 'Half', 'Whole.'])
      expect(new Set(messages.map(m => m.id)).size).toBe(3)
      expect(sent[1]?.messages.map(m => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
    })

    it('answers a message whose reply never came', async () => {
      await all(await send('Hi'))
      const [, reply] = await db.select().from(chatMessages).orderBy(chatMessages.position)
      await db.delete(chatMessages).where(eq(chatMessages.id, reply!.id))
      await all(await again())
      expect((await view()).messages.map(textOf)).toEqual(['Hi', 'Done.'])
    })

    it('refuses when there is a good reply, no chat, or another person', async () => {
      await expect(again()).rejects.toMatchObject({ statusCode: 404 })
      await all(await send('Hi'))
      await expect(again()).rejects.toMatchObject({ statusCode: 409 })
      const other = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1988-05-01', gender: 'male' })).id
      await expect(again(other)).rejects.toMatchObject({ statusCode: 404 })
      expect((await view()).messages).toHaveLength(2)
    })
  })

  describe('what a waiting claim is worth', () => {
    const suggest = async (...claimsMade: object[]) => {
      turns = [uses('suggest_claims', { year: 2026, claims: claimsMade }), says('Check the card.')]
      await all(await send('I bought things'))
    }
    const item = (amount: string, code = 'LIFESTYLE') => ({ code, amount, label: `Item ${amount}`, claimant: 'self' })
    const worth = async () => (await view()).claims.map(c => c.worth)
    const tax = async () => (await yearView(db, aina, 2026, '2026-12-25')).confirmed.taxSen
    const salary = () => addSource(db, { personId: aina, kind: 'job', name: 'Acme', startDate: '2026-01-01', monthlySen: RM(9000) })

    it('adds up to what confirming all of them saves, within the limit', async () => {
      await salary()
      const before = await tax()
      await suggest(item('2000'), item('900'), item('100'))
      // Saved together, so the list has no order of its own. The card does.
      const list = (await view()).claims.toSorted((x, y) => y.amountSen - x.amountSen).map(c => c.worth)
      expect(list.map(w => [w?.countsSen, w?.aloneSen])).toEqual([[RM(2000), RM(2000)], [RM(500), RM(900)], [0, RM(100)]])
      for (const { id } of (await view()).claims) await confirmClaim(db, id)
      const saved = before - await tax()
      expect(saved).toBeGreaterThan(0)
      expect(list.reduce((n, w) => n + w!.savesSen, 0)).toBe(saved)
      expect(await worth()).toEqual([null, null, null])
    })

    it('works out each card from what counts now, not from other cards', async () => {
      await salary()
      await suggest(item('2400'))
      await suggest(item('2500'))
      expect((await worth()).map(w => w?.countsSen)).toEqual([RM(2400), RM(2500)])
      await confirmClaim(db, (await view()).claims[0]!.id)
      expect((await worth())[1]).toMatchObject({ countsSen: RM(100), aloneSen: RM(100) })
    })

    it('says what counts, but promises no saving, before any income is recorded', async () => {
      await suggest(item('3000'))
      expect(await worth()).toEqual([{ savesSen: 0, countsSen: RM(2500), aloneSen: RM(2500), refused: null }])
    })
  })

  it('wants words or a file, within the limits', () => {
    const ok = (over: object) => zSendMessage.safeParse({ person: randomUUID(), year: 2026, text: 'Hi', documentIds: [], ...over }).success
    const ids = (n: number) => Array.from({ length: n }, () => randomUUID())
    expect([ok({}), ok({ text: ' ' }), ok({ text: '', documentIds: ids(1) }), ok({ documentIds: ids(11) }), ok({ text: 'x'.repeat(4001) }), ok({ person: 'me' })])
      .toEqual([true, false, true, false, false, false])
    // Trying again sends nothing new.
    expect([ok({ text: '', again: true }), ok({ again: true })]).toEqual([true, false])
  })
})
