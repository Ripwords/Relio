import { z } from 'zod'
import { getDb } from '../../../db/client'
import { undoRepeats } from '../../services/repeat-bills'

const Body = z.object({ personId: zId, claimIds: zIds }).strict()

export default defineEventHandler(async (event) => {
  const { personId, claimIds } = await bodyOf(event, Body)
  await undoRepeats(getDb(), personId, claimIds)
  return { ok: true }
})
