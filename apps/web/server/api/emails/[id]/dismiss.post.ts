import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { dismissFind } from '../../../services/mailboxes'

const Body = z.object({ skipSender: z.boolean() })

export default defineEventHandler(async event => ({ hidden: await dismissFind(getDb(), encryptionKey(), idOf(event), (await bodyOf(event, Body)).skipSender) }))
