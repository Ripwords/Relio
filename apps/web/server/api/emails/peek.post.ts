import { z } from 'zod'
import { getDb } from '../../../db/client'
import { withMail } from '../../lib/mail'
import { peekFound } from '../../services/mail-search'

const Body = z.object({ person: zId, ref: z.object({ mailboxId: zId, folder: z.string().min(1).max(1000), uid: z.number().int().positive(), uidValidity: z.string().min(1).max(40) }) })

export default defineEventHandler(async (event) => {
  const { person, ref } = await bodyOf(event, Body)
  return peekFound(getDb(), encryptionKey(), person, ref, withMail)
})
