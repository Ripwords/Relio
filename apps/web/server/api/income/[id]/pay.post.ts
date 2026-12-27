import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { todayInMalaysia } from '../../../services/common'
import { usePayslipPay } from '../../../services/payslips'

/** The lines the person saw and pressed for. They are refused if the payslips or the records no longer give exactly these. */
const Line = z.object({
  key: z.string().regex(/^(?:pay|bonus):\d{1,2}$/), kind: z.enum(['pay', 'bonus']), month: z.number().int().min(1).max(12),
  amountSen: zSen, date: zDate, differs: z.boolean(), replaces: z.array(zSen).max(24),
}).strict()
const Body = z.object({ year: zYear, lines: z.array(Line).min(1).max(36) })

export default defineEventHandler(async (event) => {
  const { year, lines } = await bodyOf(event, Body)
  return usePayslipPay(getDb(), idOf(event), year, todayInMalaysia(), lines)
})
