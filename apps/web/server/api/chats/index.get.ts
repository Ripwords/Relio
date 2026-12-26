import { z } from 'zod'
import { getDb } from '../../../db/client'
import { listChats } from '../../services/chats'

const Query = z.object({ person: zId })

export default defineEventHandler(async event => listChats(getDb(), encryptionKey(), queryOf(event, Query).person))
