import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { updateSource } from '../../../services/income'

const Body = z.object({
  name: zName, startDate: zDate, endDate: zDate.nullable(), isRegular: zAnswer, isBusiness: zAnswer, oneOffReason: zNote, hasDates: z.boolean(),
}).partial().refine(b => Object.keys(b).length > 0)

export default defineEventHandler(async (event) => {
  await updateSource(getDb(), idOf(event), await bodyOf(event, Body))
  return { ok: true }
})
