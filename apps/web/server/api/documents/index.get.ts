import { z } from 'zod'
import { getDb } from '../../../db/client'
import { listDocuments } from '../../services/documents'

const Query = z.object({ person: zId, year: zYear.optional(), search: z.string().trim().max(100).optional(), binned: z.literal('1').optional() })

export default defineEventHandler((event) => {
  const { person, year, search, binned } = queryOf(event, Query)
  return listDocuments(getDb(), vault(), { personId: person, year, search: search || undefined, binned: binned === '1' })
})
