import { z } from 'zod'
import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { acceptJobOffer } from '../../services/payslip-jobs'

/** The job the person saw offered, with the payslips it was made of. Refused if they are no longer exactly these. */
const Body = z.object({ personId: zId, key: z.string().min(1).max(200), documentIds: z.array(zId).min(1).max(600) })

export default defineEventHandler(async (event) => {
  const { personId, ...seen } = await bodyOf(event, Body)
  return acceptJobOffer(getDb(), personId, seen, todayInMalaysia())
})
