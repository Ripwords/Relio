import { getDb } from '../../../../db/client'
import { removeClaim } from '../../../services/claims'

export default defineEventHandler(async (event) => {
  await removeClaim(getDb(), idOf(event))
  return { ok: true }
})
