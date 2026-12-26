import { getDb } from '../../../../db/client'
import { withMail } from '../../../lib/mail'
import { viewFind } from '../../../services/mailboxes'

export default defineEventHandler(event => viewFind(getDb(), encryptionKey(), idOf(event), withMail))
