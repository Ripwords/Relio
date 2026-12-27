import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { todayInMalaysia } from '../../../services/common'
import { usePayslipMonths, usePayslipPay } from '../../../services/payslips'

/** The lines the person saw and pressed for. They are refused if the payslips or the records no longer give exactly these. */
const Line = z.object({
  key: z.string().regex(/^(?:pay|bonus):\d{1,2}$/), kind: z.enum(['pay', 'bonus']), month: z.number().int().min(1).max(12),
  amountSen: zSen, date: zDate, differs: z.boolean(), replaces: z.array(zSen).max(24),
}).strict()
/** For a job with irregular pay: the totals the person saw, and the months whose pay they pressed to record as paid. */
const Gap = z.object({
  payslipsSen: zSen, recordedSen: zSen, bonuses: z.boolean(),
  months: z.array(z.object({ month: z.number().int().min(1).max(12), amountSen: zSen }).strict()).min(1).max(12),
}).strict()
const Body = z.union([z.object({ year: zYear, lines: z.array(Line).min(1).max(36) }), z.object({ year: zYear, gap: Gap })])

export default defineEventHandler(async (event) => {
  const body = await bodyOf(event, Body)
  return 'gap' in body
    ? usePayslipMonths(getDb(), idOf(event), body.year, todayInMalaysia(), body.gap)
    : usePayslipPay(getDb(), idOf(event), body.year, todayInMalaysia(), body.lines)
})
