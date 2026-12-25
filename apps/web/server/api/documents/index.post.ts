import { z } from 'zod'
import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { MAX_BYTES, listDocuments, saveDocument } from '../../services/documents'
import { readDocument } from '../../services/reading'

const FORM_OVERHEAD = 16 * 1024

export default defineEventHandler(async (event) => {
  const { person, year } = queryOf(event, zPersonYearQuery)
  // Checked before the body is held in memory.
  const length = z.coerce.number().int().positive().safeParse(getHeader(event, 'content-length'))
  if (!length.success) throw createError({ statusCode: 411, statusMessage: 'The file did not arrive whole. Try again.' })
  if (length.data > MAX_BYTES + FORM_OVERHEAD) throw createError({ statusCode: 413, statusMessage: 'This file is larger than 25 MB.' })

  const file = (await readMultipartFormData(event))?.find(part => part.name === 'file' && part.filename)
  if (!file?.filename) throw createError({ statusCode: 400, statusMessage: 'Choose a file to add.' })
  const db = getDb()
  const { id, duplicate } = await saveDocument(db, vault(), { personId: person, year, fileName: file.filename.slice(0, 200), bytes: file.data })
  if (!duplicate) await readDocument(db, vault(), id, todayInMalaysia())
  // A copy may already be filed under another person or year.
  const document = (await listDocuments(db, vault(), { personId: person })).find(d => d.id === id) ?? null
  return { id, duplicate, document }
})
