import { getDb } from '../../../../../db/client'
import { previewDraft } from '../../../../services/rule-drafts'

export default defineEventHandler(async event => previewDraft(getDb(), encryptionKey(), idOf(event), (await bodyOf(event, zTargets)).targets))
