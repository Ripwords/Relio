import { z } from 'zod'
import { getDb } from '../../../db/client'
import { setProviderKey } from '../../services/settings'

const Body = z.object({ key: z.string().trim().min(20).max(300).regex(/^[\x21-\x7E]+$/).nullable() })

export default defineEventHandler(async (event) => {
  await setProviderKey(getDb(), (await bodyOf(event, Body)).key, encryptionKey())
  return { ok: true }
})
