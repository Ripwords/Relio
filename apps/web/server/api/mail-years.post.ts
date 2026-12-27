import { inArray } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../../db/client'
import { mailboxes } from '../../db/schema'
import { todayInMalaysia } from '../services/common'
import type { LookThroughInput } from '../services/job-kinds'
import { lookThroughYear } from '../services/mailboxes'

const Body = z.object({ year: zYear })

/** Marks the year to be gone through, and starts on it at once. What one go does not reach, the hourly check goes on with. */
export default defineEventHandler(async (event) => {
  const { year } = await bodyOf(event, Body)
  const started = await lookThroughYear(getDb(), year, todayInMalaysia())
  if (!started.length) return { started: 0, job: null }
  const boxes = await getDb().select({ id: mailboxes.id, address: mailboxes.address }).from(mailboxes).where(inArray(mailboxes.id, started))
  const input: LookThroughInput = { year, boxes: started.flatMap(id => boxes.find(b => b.id === id) ?? []) }
  return { started: started.length, job: await jobs().add('look-through', null, input, { key: `year ${year}` }) }
})
