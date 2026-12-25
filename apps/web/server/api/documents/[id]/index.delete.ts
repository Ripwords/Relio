import { getDb } from '../../../../db/client'
import { binDocument } from '../../../services/documents'

export default defineEventHandler(async (event) => {
  await binDocument(getDb(), idOf(event))
  return { ok: true }
})
