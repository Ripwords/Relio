import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { binDuplicate } from '../../../services/documents'
import { BIN_AT_ONCE } from '../../../../shared/duplicates'

// The copies the person ticked, this one among them. More than the notice lets anyone tick is settled in more than one press.
const Body = z.object({ keptId: zId, alsoIds: z.array(zId).max(BIN_AT_ONCE - 1).optional() }).strict()

/**
 * This copy goes to the bin because the other one is kept, and with it the further copies of the same bill named in `alsoIds`, and no others: all or none.
 * Answers with what to send back to undo it.
 */
export default defineEventHandler(async (event) => {
  const { keptId, alsoIds = [] } = await bodyOf(event, Body)
  return binDuplicate(getDb(), [idOf(event), ...alsoIds], keptId)
})
