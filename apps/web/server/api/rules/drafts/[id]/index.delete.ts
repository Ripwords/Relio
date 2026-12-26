import { getDb } from '../../../../../db/client'
import { removeDraft } from '../../../../services/rule-drafts'

export default defineEventHandler(async (event) => {
  await removeDraft(getDb(), idOf(event))
  return { ok: true }
})
