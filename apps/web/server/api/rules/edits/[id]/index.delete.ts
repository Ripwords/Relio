import { getDb } from '../../../../../db/client'
import { removeUnused } from '../../../../services/rule-edits'

export default defineEventHandler(async (event) => {
  await removeUnused(getDb(), idOf(event))
  return { ok: true }
})
