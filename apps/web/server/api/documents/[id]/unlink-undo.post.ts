import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { restoreProof } from '../../../services/proof'

const Target = z.union([z.object({ claimId: zId }).strict(), z.object({ sourceId: zId }).strict(), z.object({ eventId: zId }).strict()])
const Body = z.object({
  target: Target, removed: z.boolean(), auto: z.boolean(),
  payment: z.object({ sourceId: zId, date: zDate, amountSen: zSen, label: z.string().max(120).nullable() }).strict().nullable(),
  transfer: z.object({ what: z.enum(['side', 'job', 'none']), sourceId: zId.nullable(), decidedAt: z.string().datetime().nullable() }).strict().nullable(),
}).strict()

export default defineEventHandler(async (event) => {
  await restoreProof(getDb(), idOf(event), await bodyOf(event, Body))
  return { ok: true }
})
