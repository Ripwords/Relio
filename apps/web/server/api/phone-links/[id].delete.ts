import { getDb } from '../../../db/client'
import { stopPhoneLink } from '../../services/phone-links'

export default defineEventHandler(async (event) => {
  await stopPhoneLink(getDb(), idOf(event))
  return { ok: true }
})
