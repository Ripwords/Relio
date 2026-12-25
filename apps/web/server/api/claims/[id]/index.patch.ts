import { claimants } from '@relio/tax-rules'
import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { updateClaim } from '../../../services/claims'

const Body = z.object({
  code: z.string().max(60), amountSen: zSen.positive(), claimant: z.enum(claimants).nullable(), childId: zId.nullable(), note: zNote,
}).partial().refine(b => Object.keys(b).length > 0)

export default defineEventHandler(async (event) => {
  await updateClaim(getDb(), idOf(event), await bodyOf(event, Body))
  return { ok: true }
})
