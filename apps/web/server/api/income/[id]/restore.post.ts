import { getDb } from '../../../../db/client'
import { restoreSource } from '../../../services/income'

/** Undo of removing an income: it counts again, exactly as it was. */
export default defineEventHandler(async (event) => {
  await restoreSource(getDb(), idOf(event))
  return { ok: true }
})
