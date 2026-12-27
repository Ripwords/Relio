import { claimants } from '@relio/tax-rules'
import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { restoreLineClaim } from '../../../services/statements'

const Body = z.object({
  taken: z.object({
    id: zId, personId: zId, year: zYear, code: z.string().min(1).max(60), amountSen: zSen,
    claimant: z.enum(claimants).nullable(), childId: zId.nullable(), status: z.enum(['suggested', 'confirmed']), note: z.string().max(500).nullable(),
    answeredAmong: z.array(z.string().max(60)).max(50).nullable(), whoKept: z.array(z.enum(claimants)).max(3), createdAt: z.string().datetime(),
  }).strict(),
}).strict()

/** Puts back the claim a line's Remove took, exactly as it was. */
export default defineEventHandler(async (event) => {
  const { taken } = await bodyOf(event, Body)
  await restoreLineClaim(getDb(), idOf(event), taken)
  return { ok: true }
})
