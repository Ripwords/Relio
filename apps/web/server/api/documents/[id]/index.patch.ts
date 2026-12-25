import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { updateDocument } from '../../../services/documents'

const Body = z.object({
  year: zYear, personId: zId, kind: z.enum(['receipt', 'income', 'other']).nullable(), vendor: zName.nullable(), documentDate: zDate.nullable(), totalSen: zSen.nullable(),
}).partial().refine(b => Object.keys(b).length > 0)

/** Typed by a person, so a later machine reading only fills gaps. */
export default defineEventHandler(async (event) => {
  await updateDocument(getDb(), vault(), idOf(event), { ...await bodyOf(event, Body), readBy: null })
  return { ok: true }
})
