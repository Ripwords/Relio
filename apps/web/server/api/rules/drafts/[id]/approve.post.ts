import { getDb } from '../../../../../db/client'
import { approveDraft } from '../../../../services/rule-drafts'

export default defineEventHandler(async (event) => {
  const { targets, version } = await bodyOf(event, zApproval)
  return approveDraft(getDb(), encryptionKey(), idOf(event), targets, version)
})
