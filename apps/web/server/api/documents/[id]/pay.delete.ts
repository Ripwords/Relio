import { getDb } from '../../../../db/client'
import { removeTypedPay } from '../../../services/read-outcome'

/** Undo for typed pay figures. */
export default defineEventHandler(async (event) => {
  await removeTypedPay(getDb(), idOf(event))
  return { ok: true }
})
