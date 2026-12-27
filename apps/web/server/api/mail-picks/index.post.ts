import { z } from 'zod'
import { getDb } from '../../../db/client'
import { pickSender } from '../../services/mailboxes'

const Body = z.object({
  mailboxId: zId, sender: z.string().trim().min(3).max(254).regex(/^\S+@\S+$/), words: z.string().trim().max(200).nullable(),
  // Not money received from a bank: that is looked for one notice at a time, never picked up by sender.
  what: z.enum(['pay', 'insurance', 'donation', 'receipt', 'tax']),
})

export default defineEventHandler(async (event) => {
  const { mailboxId, sender, words, what } = await bodyOf(event, Body)
  return { id: await pickSender(getDb(), mailboxId, { sender, words }, what) }
})
