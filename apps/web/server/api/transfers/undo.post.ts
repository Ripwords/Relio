import { z } from 'zod'
import { getDb } from '../../../db/client'
import { undoTransfers } from '../../services/transfers'

const Body = z.object({ personId: zId, documentIds: zIds, made: z.array(zId).max(500).optional() }).strict()

export default defineEventHandler(async (event) => {
  const { personId, documentIds, made } = await bodyOf(event, Body)
  await undoTransfers(getDb(), personId, documentIds, made)
  return { ok: true }
})
