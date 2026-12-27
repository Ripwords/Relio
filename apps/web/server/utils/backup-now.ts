import type { Db } from '../../db/client'
import { backupState, type BackupState } from '../services/backup-status'
import { offsiteView } from '../services/offsite'

/** How the last backup went, as Settings shows it. */
export async function backupNow(db: Db): Promise<BackupState> {
  const view = await offsiteView(db, backupStateDir(), process.env)
  return backupState(backupStateDir(), new Date(), view.inEnv || view.destination !== null)
}
