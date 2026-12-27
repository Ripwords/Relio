import { z } from 'zod'
import { getDb } from '../../../db/client'
import { addSource } from '../../services/income'

const zLabel = z.string().trim().max(120).nullable()
const figure = zSen.nullable().optional()
const Body = z.object({
  personId: zId, kind: z.enum(['job', 'side', 'other']), name: zName, startDate: zDate.nullable().optional(), endDate: zDate.nullable().optional(),
  monthlySen: figure, isRegular: zAnswer.optional(), isBusiness: zAnswer.optional(), oneOffReason: zNote.optional(),
  pay: z.array(z.object({ from: zDate, monthlySen: zSen })).max(100).optional(),
  bonuses: z.array(z.object({ date: zDate, amountSen: zSen })).max(100).optional(),
  entries: z.array(z.object({ kind: z.enum(['paid', 'cost']), date: zDate, amountSen: zSen, label: zLabel })).max(500).optional(),
  figures: z.object({ year: zYear, totalSen: figure, pcbSen: figure, epfSen: figure, socsoSen: figure }).optional(),
  total: z.object({ year: zYear, totalSen: zSen }).nullable().optional(),
  year: zYear.optional(), totalSen: figure,
})

export default defineEventHandler(async (event) => {
  const { id } = await addSource(getDb(), await bodyOf(event, Body))
  return { id }
})
