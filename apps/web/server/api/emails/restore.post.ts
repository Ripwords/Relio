import { z } from 'zod'
import { getDb } from '../../../db/client'
import { restoreFinds } from '../../services/mailboxes'

const Body = z.object({ ids: zIds })

export default defineEventHandler(async (event) => {
  await restoreFinds(getDb(), encryptionKey(), (await bodyOf(event, Body)).ids)
  return { ok: true }
})
