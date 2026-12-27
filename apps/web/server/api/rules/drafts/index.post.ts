import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { MAX_BYTES } from '../../../services/documents'
import type { DraftInput } from '../../../services/job-kinds'
import { textOfPdf, textPasted } from '../../../services/rule-drafts'
import { useOrRefuse } from '../../../services/rule-edits'
import { lhdnNotice } from '../../../services/rule-updates'
import { formFile } from '../../../utils/form-file'

const FORM_OVERHEAD = 16 * 1024
const Body = z.union([
  z.object({ noticeId: zId }).strict(),
  z.object({ year: zYear, text: z.string(), title: z.string().trim().max(200).optional() }).strict(),
])

/** Checks what was sent, then starts the reading and answers at once. The AI service can take minutes, and nobody has to wait on this page for it. */
export default defineEventHandler(async (event) => {
  const db = getDb()
  // Checked before the body is held in memory.
  const length = z.coerce.number().int().positive().safeParse(getHeader(event, 'content-length'))
  if (!length.success) throw createError({ statusCode: 411, statusMessage: 'What you sent did not arrive whole. Try again.' })
  if (length.data > MAX_BYTES + FORM_OVERHEAD) throw createError({ statusCode: 413, statusMessage: 'This file is larger than 25 MB.' })
  await requireReader()

  let input: DraftInput
  if (getHeader(event, 'content-type')?.startsWith('multipart/form-data')) {
    const { year } = queryOf(event, z.object({ year: zYear }))
    const file = await formFile(event, MAX_BYTES)
    if (!file) throw createError({ statusCode: 400, statusMessage: 'Choose a PDF to add.' })
    input = await textOfPdf({ year, fileName: file.name.slice(0, 200), bytes: file.bytes })
  }
  else {
    const body = await bodyOf(event, Body)
    input = 'noticeId' in body ? { noticeId: body.noticeId, title: (await lhdnNotice(db, body.noticeId)).title } : textPasted(body)
  }
  if ('year' in input) await useOrRefuse(db, input.year)
  return jobs().add('rule-draft', null, input)
})
