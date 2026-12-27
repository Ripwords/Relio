import { z } from 'zod'
import { getDb } from '../../../db/client'
import { changeDismissal } from '../../services/rule-updates'

const Body = z.object({ ids: z.array(zId).min(1).max(500), dismiss: z.boolean() })

export default defineEventHandler(async (event) => {
  const { ids, dismiss } = await bodyOf(event, Body)
  await changeDismissal(getDb(), ids, dismiss)
  return { ok: true }
})
