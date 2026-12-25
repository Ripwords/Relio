import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { markLhdnChecked } from '../../services/rule-updates'

export default defineEventHandler(async () => {
  await markLhdnChecked(getDb(), todayInMalaysia())
  return { ok: true }
})
