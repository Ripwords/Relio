import { getDb } from '../../../db/client'
import { backupState } from '../../services/backup-status'
import { getSetting, providerKey } from '../../services/settings'

/** Says whether a provider key is set, never what it is. */
export default defineEventHandler(async () => {
  const db = getDb()
  const [key, checked, backup] = await Promise.all([providerKey(db, encryptionKey()), getSetting(db, 'lastDocumentCheck'), backupState(backupStateDir())])
  return { readingOn: key !== null, lastDocumentCheck: checked, backup }
})
