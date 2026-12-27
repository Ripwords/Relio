import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { undoPayslipPay } from '../../../services/payslips'

const Kept = z.object({ id: zId, kind: z.enum(['rate', 'bonus']), date: zDate, amountSen: zSen, label: z.string().max(120).nullable() }).strict()
/** What taking the payslips' pay answered with: the job's pay lines and bonuses before it and after. Undo sends it back as it came. */
const Body = z.object({ before: z.array(Kept).max(500), after: z.array(Kept).max(500) })

export default defineEventHandler(async (event) => {
  await undoPayslipPay(getDb(), idOf(event), await bodyOf(event, Body))
  return { ok: true }
})
