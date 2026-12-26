import { getDb } from '../../../../db/client'
import { openDocument } from '../../../services/documents'

export default defineEventHandler(async (event) => {
  const { bytes, mime, fileName } = await openDocument(getDb(), vault(), idOf(event))
  return sendFile(event, { bytes, mime, name: fileName })
})
