import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { chatMessages, chats, claims, documents } from '../../db/schema'
import type { ChatMessage, ChatMetadata, ChatSummary, ChatView, ClaimState, SendMessage } from '../../shared/chat'
import { decryptText, encryptText } from '../utils/encryption'
import { found, refuse, type Tx } from './common'
import { incomeStates } from './income-suggestions'
import { getTaxpayer } from './people'
import { checkYear } from './rules'
import { claimNames } from './year'

type Parts = ChatMessage['parts']
interface Contents { parts: Parts, metadata?: ChatMetadata }

const MAX_TITLE = 80

const titleFrom = (text: string): string => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line
}

/** What is worth keeping: words and finished tool calls. A call cut off by Stop would break the next message. */
export function finishedParts(parts: Parts): Parts {
  return parts.flatMap((part): Parts => {
    if (part.type === 'text') return part.text.trim() ? [{ type: 'text', text: part.text }] : []
    if (part.type === 'step-start') return [{ type: 'step-start' }]
    if (!('state' in part) || (part.state !== 'output-available' && part.state !== 'output-error')) return []
    return [{ ...part, callProviderMetadata: undefined, resultProviderMetadata: undefined }]
  })
}

export const saysNothing = ({ parts }: Pick<ChatMessage, 'parts'>): boolean => parts.every(p => p.type === 'step-start')

/** Claims whose cards these messages show. */
export function claimsShown(messages: ChatMessage[]): string[] {
  return messages.flatMap(m => m.parts).flatMap((part) => {
    if (part.type !== 'tool-read_document' && part.type !== 'tool-suggest_claims' && part.type !== 'tool-suggest_premiums') return []
    if (part.state !== 'output-available' || 'problem' in part.output) return []
    return part.output.suggested.map(s => s.claimId)
  })
}

const insertMessage = (tx: Tx, key: string, chatId: string, role: ChatMessage['role'] & ('user' | 'assistant'), contents: Contents, id?: string) =>
  tx.insert(chatMessages).values({ id, chatId, role, content: encryptText(JSON.stringify(contents), key) })

export async function messagesOf(db: Db, key: string, chatId: string): Promise<ChatMessage[]> {
  const rows = await db.select().from(chatMessages).where(eq(chatMessages.chatId, chatId)).orderBy(asc(chatMessages.position))
  return rows.map(({ id, role, content }) => ({ id, role, ...JSON.parse(decryptText(content, key)) as Contents }))
}

/** Saves what the person sent, and starts the chat with its first message. */
export async function saveQuestion(db: Db, key: string, chatId: string, { person, year, text, documentIds }: SendMessage): Promise<void> {
  checkYear(year)
  await db.transaction(async (tx) => {
    await getTaxpayer(tx, person)
    const rows = documentIds.length
      ? await tx.select({ id: documents.id, fileName: documents.fileName }).from(documents)
          .where(and(inArray(documents.id, documentIds), eq(documents.personId, person), isNull(documents.binnedAt)))
      : []
    const files = documentIds.map(id => found(rows.find(r => r.id === id), 'document'))
    await tx.insert(chats).values({ id: chatId, personId: person, title: encryptText(titleFrom(text || files[0]?.fileName || ''), key) }).onConflictDoNothing()
    const [chat] = await tx.update(chats).set({ updatedAt: new Date() }).where(and(eq(chats.id, chatId), eq(chats.personId, person))).returning({ id: chats.id })
    if (!chat) throw refuse('This conversation belongs to someone else.', 409)
    await insertMessage(tx, key, chatId, 'user', {
      parts: text ? [{ type: 'text', text }] : [],
      ...(files.length && { metadata: { documents: files } }),
    })
  })
}

/** The chat may have been deleted while the reply was written. Then there is nothing to keep. */
export async function saveReply(db: Db, key: string, chatId: string, { id, parts, metadata }: ChatMessage): Promise<void> {
  const contents: Contents = { parts: finishedParts(parts), metadata }
  if (saysNothing(contents) && !metadata?.stopped && !metadata?.problem) return
  await db.transaction(async (tx) => {
    const [chat] = await tx.update(chats).set({ updatedAt: new Date() }).where(eq(chats.id, chatId)).returning({ id: chats.id })
    if (chat) await insertMessage(tx, key, chatId, 'assistant', contents, id)
  })
}

export async function listChats(db: Db, key: string, personId: string): Promise<ChatSummary[]> {
  await getTaxpayer(db, personId)
  const rows = await db.select().from(chats).where(eq(chats.personId, personId)).orderBy(desc(chats.updatedAt), asc(chats.id))
  return rows.map(({ id, title, updatedAt }) => ({ id, title: decryptText(title, key), updatedAt: updatedAt.toISOString() }))
}

async function claimStates(db: Db, personId: string, ids: string[]): Promise<ClaimState[]> {
  if (!ids.length) return []
  const rows = await db.select({ id: claims.id, year: claims.year, code: claims.code, amountSen: claims.amountSen, status: claims.status }).from(claims)
    .where(and(inArray(claims.id, ids), eq(claims.personId, personId))).orderBy(asc(claims.createdAt), asc(claims.id))
  const names = new Map<number, Map<string, string>>()
  for (const year of new Set(rows.map(r => r.year))) names.set(year, await claimNames(db, year))
  return rows.map(row => ({ ...row, name: names.get(row.year)?.get(row.code) ?? row.code }))
}

/** `writing` holds the claims of a reply that is still being written, whose cards are not saved yet. */
export async function chatView(db: Db, key: string, chatId: string, writing: ReadonlySet<string> | null): Promise<ChatView> {
  const [row] = await db.select({ personId: chats.personId }).from(chats).where(eq(chats.id, chatId))
  const { personId } = found(row, 'conversation')
  const messages = await messagesOf(db, key, chatId)
  return {
    id: chatId, messages, replying: writing !== null,
    claims: await claimStates(db, personId, [...new Set([...claimsShown(messages), ...writing ?? []])]),
    incomes: await incomeStates(db, key, chatId),
  }
}

/** Its messages and income suggestions go with it. Claims and documents stay. */
export async function removeChat(db: Db, chatId: string): Promise<void> {
  await db.delete(chats).where(eq(chats.id, chatId))
}
