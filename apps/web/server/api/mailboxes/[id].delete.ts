import { getDb } from '../../../db/client'
import { removeMailbox } from '../../services/mailboxes'

export default defineEventHandler(async (event) => {
  await removeMailbox(getDb(), idOf(event))
  return { ok: true }
})
