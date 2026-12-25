import { getDb } from '../../../../db/client'
import { restoreDocument } from '../../../services/documents'

export default defineEventHandler(async (event) => {
  await restoreDocument(getDb(), idOf(event))
  return { ok: true }
})
