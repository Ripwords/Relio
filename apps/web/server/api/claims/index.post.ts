import { claimants } from '@relio/tax-rules'
import { z } from 'zod'
import { getDb } from '../../../db/client'
import { addClaim } from '../../services/claims'

const Body = z.object({
  personId: zId, year: zYear, code: z.string().max(60), amountSen: zSen.positive(), claimant: z.enum(claimants).nullable(),
  childId: zId.nullish(), note: zNote.optional(), documentIds: z.array(zId).max(50).optional(),
})

/** Typed in by the person, so it counts at once. */
export default defineEventHandler(async (event) => {
  const { id } = await addClaim(getDb(), { ...await bodyOf(event, Body), status: 'confirmed' })
  return { id }
})
