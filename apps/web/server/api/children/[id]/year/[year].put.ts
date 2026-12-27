import { educationLevels } from '@relio/tax-rules'
import { z } from 'zod'
import { getDb } from '../../../../../db/client'
import { saveChildYear } from '../../../../services/people'
import { settleEveryone } from '../../../../services/statements'

const Body = z.object({
  education: z.enum(educationLevels).nullable(), isDisabled: zAnswer, isMarried: zAnswer, incomeExceedsRelief: zAnswer,
  shares: z.record(zId, z.number().min(0).max(100)),
}).partial()

export default defineEventHandler(async (event) => {
  await saveChildYear(getDb(), idOf(event), yearParam(event), await bodyOf(event, Body))
  // Who claims a child decides whose household the child is in.
  await settleEveryone(getDb())
  return { ok: true }
})
