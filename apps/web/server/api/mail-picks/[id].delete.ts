import { getDb } from '../../../db/client'
import { unpickSender } from '../../services/mailboxes'

export default defineEventHandler(async (event) => {
  await unpickSender(getDb(), idOf(event))
  return { ok: true }
})
