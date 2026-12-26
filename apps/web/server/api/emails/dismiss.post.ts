import { z } from 'zod'
import { getDb } from '../../../db/client'
import { dismissFinds } from '../../services/mailboxes'

const Body = z.object({ ids: zIds, skipSender: z.boolean() })

export default defineEventHandler(async (event) => {
  const { ids, skipSender } = await bodyOf(event, Body)
  return { ids: await dismissFinds(getDb(), encryptionKey(), ids, skipSender) }
})
