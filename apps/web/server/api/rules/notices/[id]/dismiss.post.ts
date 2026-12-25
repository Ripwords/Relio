import { getDb } from '../../../../../db/client'
import { dismissNotice } from '../../../../services/rule-updates'

export default defineEventHandler(async (event) => {
  await dismissNotice(getDb(), idOf(event))
  return { ok: true }
})
