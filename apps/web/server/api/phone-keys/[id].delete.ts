import { getDb } from '../../../db/client'
import { removePhoneKey } from '../../services/phone-keys'

export default defineEventHandler(async (event) => {
  await removePhoneKey(getDb(), idOf(event))
  return { ok: true }
})
