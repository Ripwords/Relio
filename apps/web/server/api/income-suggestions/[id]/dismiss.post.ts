import { getDb } from '../../../../db/client'
import { dismissIncomeSuggestion } from '../../../services/income-suggestions'

export default defineEventHandler(async (event) => {
  await dismissIncomeSuggestion(getDb(), idOf(event))
  return { ok: true }
})
