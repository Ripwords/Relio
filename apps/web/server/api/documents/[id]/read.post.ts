import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { documents } from '../../../../db/schema'
import { found } from '../../../services/common'
import type { ReadInput } from '../../../services/job-kinds'

/** `serviceId` reads with a saved service other than the one in use, such as one that can read a scan. */
const Body = z.object({ serviceId: zId }).partial()

/** Starts the reading of one document and answers at once. */
export default defineEventHandler(async (event) => {
  const { serviceId } = await readBody(event) ? await bodyOf(event, Body) : {}
  await requireReader(serviceId)
  const id = idOf(event)
  const [row] = await getDb().select({ personId: documents.personId }).from(documents).where(eq(documents.id, id))
  const input: ReadInput = { what: 'one', ids: [id], ...(serviceId ? { serviceId } : {}) }
  return jobs().add('read-documents', found(row, 'document').personId, input, { total: 1 })
})
