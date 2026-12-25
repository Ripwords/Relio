import { getDb } from '../../../../../db/client'
import { removeService } from '../../../../services/ai-services'

export default defineEventHandler(async (event) => {
  await removeService(getDb(), idOf(event))
  return { ok: true }
})
