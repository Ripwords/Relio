import { getDb } from '../../../db/client'
import { releaseHold } from '../../services/retention'

export default defineEventHandler(async (event) => {
  await releaseHold(getDb(), idOf(event))
  return { ok: true }
})
