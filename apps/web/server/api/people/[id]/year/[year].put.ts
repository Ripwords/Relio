import { factKeys, maritalStatuses } from '@relio/tax-rules'
import { z } from 'zod'
import { getDb } from '../../../../../db/client'
import { savePersonYear } from '../../../../services/people'

const Body = z.object({
  maritalStatus: z.enum(maritalStatuses).nullable().optional(),
  facts: z.record(z.enum(factKeys), zAnswer).optional(),
  property: z.object({
    priceSen: zSen.nullable(), agreementDate: zDate.nullable(), firstInterestYear: zYear.nullable(),
    sharePercent: z.number().min(0).max(100),
  }).partial().optional(),
})

export default defineEventHandler(async (event) => {
  await savePersonYear(getDb(), idOf(event), yearParam(event), await bodyOf(event, Body))
  return { ok: true }
})
