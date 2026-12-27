import { getDb } from '../../../../db/client'
import { restorePasskey } from '../../../services/passkeys'

export default defineEventHandler(async (event) => {
  await restorePasskey(getDb(), idOf(event))
  return { ok: true }
})
