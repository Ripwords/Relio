import { getDb } from '../../../db/client'
import { listServices } from '../../services/ai-services'
import { backupState } from '../../services/backup-status'
import { getSetting } from '../../services/settings'

export default defineEventHandler(async () => {
  const db = getDb()
  const [aiServices, checked, backup] = await Promise.all([listServices(db), getSetting(db, 'lastDocumentCheck'), backupState(backupStateDir())])
  return { aiServices, reader: aiServices.find(s => s.inUse) ?? null, lastDocumentCheck: checked, backup }
})
