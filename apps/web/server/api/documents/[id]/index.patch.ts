import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { saveDetails } from '../../../services/documents'

const Body = z.object({
  year: zYear, personId: zId, kind: z.enum(['receipt', 'income', 'tax', 'other', 'transfer']).nullable(), vendor: zName.nullable(), documentDate: zDate.nullable(), totalSen: zSen.nullable(),
}).partial().refine(b => Object.keys(b).length > 0)

export default defineEventHandler(async (event) => {
  await saveDetails(getDb(), vault(), idOf(event), await bodyOf(event, Body))
  return { ok: true }
})
