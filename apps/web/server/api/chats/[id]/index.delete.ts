import { getDb } from '../../../../db/client'
import { deleteChat } from '../../../services/chat-reply'

export default defineEventHandler(async (event) => {
  await deleteChat(getDb(), idOf(event))
  return { ok: true }
})
