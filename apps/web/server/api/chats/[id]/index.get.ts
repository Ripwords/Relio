import { getDb } from '../../../../db/client'
import { viewChat } from '../../../services/chat-reply'

export default defineEventHandler(async event => viewChat(getDb(), encryptionKey(), idOf(event)))
