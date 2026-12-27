import { COVERAGES } from '@relio/tax-rules'
import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { sayLine } from '../../../services/statements'

const Body = z.object({
  chosen: z.enum(['LIFE_INSURANCE', 'INSURANCE_EDU_MEDICAL']).nullable(),
  said: z.enum([...COVERAGES, 'none']).nullable(),
  again: z.literal(true),
}).partial().strict()

/** What the person says about one line of a premium statement: the relief to use, what it covers, or to suggest it again. */
export default defineEventHandler(async (event) => {
  await sayLine(getDb(), idOf(event), await bodyOf(event, Body))
  return { ok: true }
})
