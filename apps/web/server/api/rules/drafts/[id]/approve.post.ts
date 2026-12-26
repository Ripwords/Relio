import { getDb } from '../../../../../db/client'
import { approveDraft } from '../../../../services/rule-drafts'

export default defineEventHandler(async event => approveDraft(getDb(), encryptionKey(), idOf(event), (await bodyOf(event, zTargets)).targets))
