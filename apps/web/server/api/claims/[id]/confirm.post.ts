import { getDb } from '../../../../db/client'
import { confirmClaim } from '../../../services/claims'

export default defineEventHandler(async (event) => {
  await confirmClaim(getDb(), idOf(event))
  return { ok: true }
})
