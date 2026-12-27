import { z } from 'zod'
import { getDb } from '../../../db/client'
import { undoKeptWho } from '../../services/claims'

const Kept = z.object({ id: zId, who: z.array(z.enum(['spouse', 'child'])).min(1).max(2) }).strict()
const Body = z.object({ personId: zId, kept: z.array(Kept).min(1).max(2000) }).strict()

/** Takes back one Dismiss of the line on Year. */
export default defineEventHandler(async (event) => {
  const { personId, kept } = await bodyOf(event, Body)
  await undoKeptWho(getDb(), personId, kept)
  return { ok: true }
})
