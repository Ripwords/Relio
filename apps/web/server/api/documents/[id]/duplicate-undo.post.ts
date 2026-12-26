import { claimants } from '@relio/tax-rules'
import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { restoreDuplicate } from '../../../services/documents'

const Claim = z.object({
  id: zId, personId: zId, year: zYear, code: z.string().min(1).max(60), amountSen: zSen, claimant: z.enum(claimants).nullable(), childId: zId.nullable(),
  status: z.literal('suggested'), note: z.string().max(500).nullable(), createdAt: z.string().datetime(),
}).strict()
const Body = z.object({ claims: z.array(Claim).max(100) }).strict()

export default defineEventHandler(async (event) => {
  await restoreDuplicate(getDb(), idOf(event), (await bodyOf(event, Body)).claims)
  return { ok: true }
})
