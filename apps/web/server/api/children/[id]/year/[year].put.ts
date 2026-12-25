import { educationLevels } from '@relio/tax-rules'
import { z } from 'zod'
import { getDb } from '../../../../../db/client'
import { saveChildYear } from '../../../../services/people'

const Body = z.object({
  education: z.enum(educationLevels).nullable(), isDisabled: zAnswer, isMarried: zAnswer, incomeExceedsRelief: zAnswer,
  shares: z.record(zId, z.number().min(0).max(100)),
}).partial()

export default defineEventHandler(async (event) => {
  await saveChildYear(getDb(), idOf(event), yearParam(event), await bodyOf(event, Body))
  return { ok: true }
})
