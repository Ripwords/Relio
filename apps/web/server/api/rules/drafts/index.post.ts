import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { ReadingFailed, askAnthropicForChanges } from '../../../lib/ask-model'
import { MAX_BYTES } from '../../../services/documents'
import { draftFromPdf } from '../../../services/rule-updates'
import { providerKey } from '../../../services/settings'

const FORM_OVERHEAD = 16 * 1024

export default defineEventHandler(async (event) => {
  const { year } = queryOf(event, z.object({ year: zYear }))
  const db = getDb()
  const key = await providerKey(db, encryptionKey())
  if (!key) throw createError({ statusCode: 409, statusMessage: 'Turn on reading in Settings first.' })
  // Checked before the body is held in memory.
  const length = z.coerce.number().int().positive().safeParse(getHeader(event, 'content-length'))
  if (!length.success) throw createError({ statusCode: 411, statusMessage: 'The file did not arrive whole. Try again.' })
  if (length.data > MAX_BYTES + FORM_OVERHEAD) throw createError({ statusCode: 413, statusMessage: 'This file is larger than 25 MB.' })

  const file = (await readMultipartFormData(event))?.find(part => part.name === 'file' && part.filename)
  if (!file?.filename) throw createError({ statusCode: 400, statusMessage: 'Choose a PDF to add.' })
  try { return { id: await draftFromPdf(db, encryptionKey(), { year, fileName: file.filename.slice(0, 200), bytes: file.data }, askAnthropicForChanges(key)) } }
  catch (error) {
    if (error instanceof ReadingFailed) throw createError({ statusCode: 502, statusMessage: error.message })
    throw error
  }
})
