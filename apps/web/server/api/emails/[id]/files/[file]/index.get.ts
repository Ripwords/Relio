import { getDb } from '../../../../../../db/client'
import { withMail } from '../../../../../lib/mail'
import { findFile } from '../../../../../services/mailboxes'


export default defineEventHandler(async event =>
  sendFile(event, await findFile(getDb(), encryptionKey(), idOf(event), fileNumberOf(event), withMail)))
