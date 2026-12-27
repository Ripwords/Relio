import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../../../db/client'
import { documents } from '../../../db/schema'
import { refuse } from '../../services/common'
import type { ReadInput } from '../../services/job-kinds'

const Body = z.object({ person: zId, what: z.enum(['payslips', 'documents']), ids: zIds })

/** Starts reading several documents, one after another, and answers at once. Nothing is sent to the AI service before this is asked. */
export default defineEventHandler(async (event) => {
  const { person, what, ids } = await bodyOf(event, Body)
  await requireReader()
  const own = await getDb().select({ id: documents.id }).from(documents).where(and(eq(documents.personId, person), inArray(documents.id, ids)))
  const input: ReadInput = { what, ids: [...new Set(ids)].filter(id => own.some(d => d.id === id)) }
  if (!input.ids.length) throw refuse('Those documents are no longer in Records.', 404)
  return jobs().add('read-documents', person, input, { total: input.ids.length })
})
