import { z } from 'zod'
import { getDb } from '../../../db/client'
import { withMail } from '../../lib/mail'
import { openLocked } from '../../services/mailboxes'

const Body = z.object({ person: zId })

export default defineEventHandler(async event =>
  ({ opened: await openLocked(getDb(), encryptionKey(), (await bodyOf(event, Body)).person, withMail) }))
