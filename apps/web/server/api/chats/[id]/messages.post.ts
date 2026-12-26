import { createUIMessageStreamResponse } from 'ai'
import { getDb } from '../../../../db/client'
import { sendMessage } from '../../../services/chat-reply'
import { todayInMalaysia } from '../../../services/common'

export default defineEventHandler(async (event) => {
  const message = await bodyOf(event, zSendMessage)
  const using = { db: getDb(), vault: vault(), service: await requireReader(), today: todayInMalaysia() }
  return createUIMessageStreamResponse({
    stream: await sendMessage(using, idOf(event), message),
    headers: { 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
  })
})
