import { z } from 'zod'
import { CHAT_LIMITS } from '../../shared/chat'
import { zId, zYear } from './input'

export const zSendMessage = z.object({
  person: zId,
  year: zYear,
  text: z.string().trim().max(CHAT_LIMITS.characters),
  documentIds: z.array(zId).max(CHAT_LIMITS.files).transform(ids => [...new Set(ids)]),
  again: z.boolean().optional(),
}).refine(m => m.again ? !m.text && !m.documentIds.length : m.text || m.documentIds.length, { path: ['text'] })
