import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { askForProposalsWith } from '../../../lib/ask-model'
import { MAX_BYTES } from '../../../services/documents'
import { draftFromNotice, draftFromPdf, draftFromText } from '../../../services/rule-drafts'

const FORM_OVERHEAD = 16 * 1024
const Body = z.union([
  z.object({ noticeId: zId }).strict(),
  z.object({ year: zYear, text: z.string(), title: z.string().trim().max(200).optional() }).strict(),
])

export default explainingFailures(async (event) => {
  const db = getDb()
  // Checked before the body is held in memory.
  const length = z.coerce.number().int().positive().safeParse(getHeader(event, 'content-length'))
  if (!length.success) throw createError({ statusCode: 411, statusMessage: 'What you sent did not arrive whole. Try again.' })
  if (length.data > MAX_BYTES + FORM_OVERHEAD) throw createError({ statusCode: 413, statusMessage: 'This file is larger than 25 MB.' })
  const ask = askForProposalsWith(await requireReader())

  if (getHeader(event, 'content-type')?.startsWith('multipart/form-data')) {
    const { year } = queryOf(event, z.object({ year: zYear }))
    const file = (await readMultipartFormData(event))?.find(part => part.name === 'file' && part.filename)
    if (!file?.filename) throw createError({ statusCode: 400, statusMessage: 'Choose a PDF to add.' })
    return { id: await draftFromPdf(db, encryptionKey(), { year, fileName: file.filename.slice(0, 200), bytes: file.data }, ask) }
  }
  const body = await bodyOf(event, Body)
  return { id: 'noticeId' in body ? await draftFromNotice(db, encryptionKey(), body.noticeId, ask) : await draftFromText(db, encryptionKey(), body, ask) }
})
