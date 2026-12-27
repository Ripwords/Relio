import { z } from 'zod'
import { getDb } from '../../../db/client'
import { withMail } from '../../lib/mail'
import { todayInMalaysia } from '../../services/common'
import { lookForMail, lookForPayslips } from '../../services/mail-search'

const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
/** Either the months of a job with no payslip, or what someone typed. What is typed is in the body, so it is in no address and no log. */
const Body = z.union([
  z.object({ person: zId, job: zId, months: z.array(zMonth).min(1).max(12) }),
  z.object({ person: zId, text: z.string().trim().min(1).max(4000), month: zMonth.nullable() }),
])

export default defineEventHandler(async (event) => {
  const body = await bodyOf(event, Body)
  const deps = { withMail, today: todayInMalaysia() }
  return 'job' in body
    ? lookForPayslips(getDb(), encryptionKey(), body.person, body.job, body.months, deps)
    : lookForMail(getDb(), encryptionKey(), body.person, body.text, body.month, deps)
})
