import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { todayInMalaysia } from '../../../services/common'
import { acceptPayslipTotals } from '../../../services/payslips'

/** The figures the person saw and accepted. They are refused if the payslips no longer add up to them. */
const Body = z.object({ year: zYear, figures: z.object({ pcbSen: zSen, epfSen: zSen, socsoSen: zSen }).partial().strict() })

export default defineEventHandler(async (event) => {
  const { year, figures } = await bodyOf(event, Body)
  return acceptPayslipTotals(getDb(), idOf(event), year, todayInMalaysia(), figures)
})
