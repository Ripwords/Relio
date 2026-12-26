import { z } from 'zod'
import { getDb } from '../../../db/client'
import { withMail } from '../../lib/mail'
import { unlockFinds } from '../../services/mailboxes'

const Body = z.object({ person: zId, password: zFilePassword })

export default defineEventHandler(async (event) => {
  const { person, password } = await bodyOf(event, Body)
  return unlockFinds(getDb(), encryptionKey(), person, password, withMail)
})
