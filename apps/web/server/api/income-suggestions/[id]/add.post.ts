import { getDb } from '../../../../db/client'
import { addIncomeSuggestion } from '../../../services/income-suggestions'

export default defineEventHandler(async (event) => {
  await addIncomeSuggestion(getDb(), encryptionKey(), idOf(event))
  return { ok: true }
})
