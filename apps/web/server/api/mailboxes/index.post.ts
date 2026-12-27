import { z } from 'zod'
import { getDb } from '../../../db/client'
import { withMail } from '../../lib/mail'
import { todayInMalaysia } from '../../services/common'
import { addMailbox } from '../../services/mailboxes'

const Body = z.object({
  personId: zId,
  address: z.string().trim().email().max(254),
  host: z.string().trim().max(253).regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i),
  password: z.string().min(1).max(500),
})

export default defineEventHandler(async (event) => {
  const id = await addMailbox(getDb(), encryptionKey(), await bodyOf(event, Body), withMail, todayInMalaysia())
  // A first check can take minutes, so nobody waits for it.
  return { id, job: await checkMailSoon(id) }
})
