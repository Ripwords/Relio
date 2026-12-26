import { z } from 'zod'
import { getDb } from '../../../../../db/client'
import { withMail } from '../../../../lib/mail'
import { findFile } from '../../../../services/mailboxes'

const FileNumber = z.coerce.number().int().min(0).max(99)

export default defineEventHandler(async event =>
  sendFile(event, await findFile(getDb(), encryptionKey(), idOf(event), FileNumber.parse(getRouterParam(event, 'file')), withMail)))
