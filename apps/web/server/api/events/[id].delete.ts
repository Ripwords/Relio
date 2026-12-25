import { getDb } from '../../../db/client'
import { removeEvent } from '../../services/income'

export default defineEventHandler(async (event) => {
  await removeEvent(getDb(), idOf(event))
  return { ok: true }
})
