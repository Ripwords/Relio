import { z } from 'zod'
import { getDb } from '../../../db/client'
import { addSource } from '../../services/income'

const Body = z.object({
  personId: zId, kind: z.enum(['job', 'side', 'other']), name: zName, startDate: zDate, endDate: zDate.nullable().optional(),
  monthlySen: zSen.nullable().optional(), isRegular: zAnswer.optional(), oneOffReason: zNote.optional(),
  year: zYear.optional(), totalSen: zSen.nullable().optional(),
})

export default defineEventHandler(async (event) => {
  const { id } = await addSource(getDb(), await bodyOf(event, Body))
  return { id }
})
