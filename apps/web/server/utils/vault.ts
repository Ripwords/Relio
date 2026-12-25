import { join } from 'node:path'
import type { Vault } from '../services/documents'

/** Shared with the backup container: a marker while it copies, and the result of its last run. */
export const backupStateDir = (): string => process.env.BACKUP_STATE_DIR ?? join(process.cwd(), '.data', 'backup-state')

export const vault = (): Vault => ({
  dir: process.env.DOCUMENTS_DIR ?? join(process.cwd(), '.data', 'documents'),
  key: encryptionKey(),
  backupRunningFile: join(backupStateDir(), 'running'),
})
