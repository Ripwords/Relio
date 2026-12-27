import { z } from 'zod'
import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { MAX_BYTES } from '../../services/documents'
import { endFile, startFile } from '../../services/phone-links'
import { addDocument } from '../../services/reading'
import { describeError } from '../../utils/describe-error'
import { formFile } from '../../utils/form-file'
import { fileNameOf, linkTokenOf } from '../../utils/phone-link'

const FORM_OVERHEAD = 16 * 1024

/** One photo or PDF from a phone that scanned a link. It is kept the way every other upload is. */
export default defineEventHandler(async (event) => {
  const db = getDb()
  // Before anything of the file is read. A link that does not work gets the same answer whatever it sends.
  const place = await startFile(db, linkTokenOf(event), fileNameOf(event))
  try {
    const length = z.coerce.number().int().positive().safeParse(getHeader(event, 'content-length'))
    if (!length.success) throw createError({ statusCode: 411, statusMessage: 'The file did not arrive whole. Try again.' })
    if (length.data > MAX_BYTES + FORM_OVERHEAD) throw createError({ statusCode: 413, statusMessage: 'This file is larger than 25 MB.' })
    const file = await formFile(event, MAX_BYTES)
    if (!file) throw createError({ statusCode: 400, statusMessage: 'No file arrived. Try again.' })
    const saved = await addDocument(db, vault(), { personId: place.personId, year: place.year, fileName: file.name, bytes: file.bytes }, todayInMalaysia())
    await endFile(db, place.id, { status: saved.duplicate ? 'duplicate' : 'added', name: file.name, documentId: saved.id })
  }
  catch (error) {
    const status = isError(error) ? error.statusCode : 500
    await endFile(db, place.id, { status: status === 415 ? 'wrong' : status === 413 ? 'large' : 'failed' })
    if (status < 500) throw error
    console.error(`[from-phone] a file could not be saved\n${describeError(error)}`)
    throw createError({ statusCode: 500, statusMessage: 'Relio could not save this. Try again.' })
  }
  // The same for a copy, so a link cannot be used to find out what is kept here.
  return { ok: true }
})
