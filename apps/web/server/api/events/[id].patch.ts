import { z } from 'zod'
import { getDb } from '../../../db/client'
import { updateEvent } from '../../services/income'

const Body = z.object({ date: zDate, amountSen: zSen, label: z.string().trim().max(120).nullable().optional() })

export default defineEventHandler(async (event) => {
  await updateEvent(getDb(), idOf(event), await bodyOf(event, Body))
  return { ok: true }
})
