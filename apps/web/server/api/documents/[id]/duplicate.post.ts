import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { binDuplicate } from '../../../services/documents'

// A bill kept more often than this is settled in more than one press.
const Body = z.object({ keptId: zId, alsoIds: z.array(zId).max(50).optional() }).strict()

/**
 * This copy goes to the bin because the other one is kept, and with it any further copies of the same bill named in `alsoIds`: all or none.
 * Answers with what to send back to undo it.
 */
export default defineEventHandler(async (event) => {
  const { keptId, alsoIds = [] } = await bodyOf(event, Body)
  return binDuplicate(getDb(), [idOf(event), ...alsoIds], keptId)
})
