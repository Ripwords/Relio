import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { retentionOf, reviewDue } from '../../services/retention'

export default defineEventHandler(async () => {
  const [years, review] = await Promise.all([retentionOf(getDb()), reviewDue(getDb(), todayInMalaysia())])
  return { years, review }
})
