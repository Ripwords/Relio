import { z } from 'zod'
import { getDb } from '../../../db/client'
import { listFinds } from '../../services/mailboxes'

const Query = z.object({ person: zId })

export default defineEventHandler(event => listFinds(getDb(), encryptionKey(), queryOf(event, Query).person))
