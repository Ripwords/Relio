import { getDb } from '../../../../db/client'
import { ruleDrafts } from '../../../services/rule-drafts'

export default defineEventHandler(() => ruleDrafts(getDb(), encryptionKey()))
