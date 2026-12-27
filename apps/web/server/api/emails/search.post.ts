import { z } from 'zod'
import { getDb } from '../../../db/client'
import type { SearchInput } from '../../services/job-kinds'
import { checkAsked } from '../../services/mail-search'
import { getTaxpayer } from '../../services/people'

const zMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
/** Either the months of a job with no payslip, or what someone typed. What is typed is in the body, so it is in no address and no log. */
const Body = z.union([
  z.object({ person: zId, job: zId, months: z.array(zMonth).min(1).max(12) }),
  z.object({ person: zId, text: z.string().trim().min(1).max(4000), month: zMonth.nullable() }),
])

/** Starts the search and answers at once. What it finds waits with the job, for whoever opens it. */
export default defineEventHandler(async (event) => {
  const input: SearchInput = await bodyOf(event, Body)
  await getTaxpayer(getDb(), input.person)
  if ('text' in input) checkAsked(input.text)
  return jobs().add('search-mail', input.person, input)
})
