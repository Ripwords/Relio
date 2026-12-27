import { claimants } from '@relio/tax-rules'
import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { restoreDuplicate } from '../../../services/documents'

const Claim = z.object({
  id: zId, personId: zId, year: zYear, code: z.string().min(1).max(60), amountSen: zSen, claimant: z.enum(claimants).nullable(), childId: zId.nullable(),
  status: z.literal('suggested'), note: z.string().max(500).nullable(),
  answeredAmong: z.array(z.string().max(60)).max(200).nullable(), whoKept: z.array(z.enum(claimants)).max(claimants.length), createdAt: z.string().datetime(), documentIds: z.array(zId).max(51).optional(),
}).strict()
const Body = z.object({ claims: z.array(Claim).max(100), alsoIds: z.array(zId).max(50).optional() }).strict()

/** Brings this copy back from the bin, with the further copies in `alsoIds` that went in the same press, and the suggested claims that went with them. */
export default defineEventHandler(async (event) => {
  const { claims, alsoIds = [] } = await bodyOf(event, Body)
  await restoreDuplicate(getDb(), [idOf(event), ...alsoIds], claims)
  return { ok: true }
})
