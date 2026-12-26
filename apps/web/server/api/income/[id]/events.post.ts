import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { addEvent } from '../../../services/income'

const Body = z.object({ kind: z.enum(['rate', 'bonus', 'paid', 'cost']), date: zDate, amountSen: zSen, label: z.string().trim().max(120).nullable().optional() })

export default defineEventHandler(async (event) => {
  await addEvent(getDb(), idOf(event), await bodyOf(event, Body))
  return { ok: true }
})
