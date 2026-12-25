import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { addEvent } from '../../../services/income'

const Body = z.object({ kind: z.enum(['rate', 'bonus']), date: zDate, amountSen: zSen })

export default defineEventHandler(async (event) => {
  await addEvent(getDb(), idOf(event), await bodyOf(event, Body))
  return { ok: true }
})
