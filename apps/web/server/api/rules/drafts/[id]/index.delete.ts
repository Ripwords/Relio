import { getDb } from '../../../../../db/client'
import { removeDraft } from '../../../../services/rule-updates'

export default defineEventHandler(async (event) => {
  await removeDraft(getDb(), idOf(event))
  return { ok: true }
})
