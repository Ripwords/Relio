import { getDb } from '../../../db/client'
import { listMailboxes } from '../../services/mailboxes'

export default defineEventHandler(() => listMailboxes(getDb()))
