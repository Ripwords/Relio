import { getDb } from '../../../db/client'
import { unskipSender } from '../../services/mailboxes'

export default defineEventHandler(async (event) => {
  await unskipSender(getDb(), idOf(event))
  return { ok: true }
})
