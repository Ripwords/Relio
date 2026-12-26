import { stopReply } from '../../../services/chat-reply'

export default defineEventHandler((event) => {
  stopReply(idOf(event))
  return { ok: true }
})
