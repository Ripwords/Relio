import { z } from 'zod'
import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { MAX_BYTES } from '../../services/documents'
import { addDocument } from '../../services/reading'
import { formFile } from '../../utils/form-file'

const FORM_OVERHEAD = 16 * 1024

export default defineEventHandler(async (event) => {
  const { person, year } = queryOf(event, zPersonYearQuery)
  // Checked before the body is held in memory.
  const length = z.coerce.number().int().positive().safeParse(getHeader(event, 'content-length'))
  if (!length.success) throw createError({ statusCode: 411, statusMessage: 'The file did not arrive whole. Try again.' })
  if (length.data > MAX_BYTES + FORM_OVERHEAD) throw createError({ statusCode: 413, statusMessage: 'This file is larger than 25 MB.' })

  const file = await formFile(event, MAX_BYTES)
  if (!file) throw createError({ statusCode: 400, statusMessage: 'Choose a file to add.' })
  return addDocument(getDb(), vault(), { personId: person, year, fileName: file.name, bytes: file.bytes }, todayInMalaysia())
})
