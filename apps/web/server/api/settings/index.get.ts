import { getDb } from '../../../db/client'
import { dropboxAddress } from '../../lib/offsite-sign-in'
import { listServices } from '../../services/ai-services'
import { backupReport, backupState } from '../../services/backup-status'
import { offsiteProviders, offsiteView } from '../../services/offsite'
import { getSetting } from '../../services/settings'

export default defineEventHandler(async () => {
  const db = getDb()
  const [aiServices, checked, view, keysNoted] = await Promise.all([
    listServices(db), getSetting(db, 'lastDocumentCheck'), offsiteView(db, backupStateDir(), process.env), getSetting(db, 'offsiteKeysNoted'),
  ])
  const { google, dropbox } = offsiteProviders(process.env)
  const offsite = {
    ...view,
    /** False or null when whoever runs the server has not registered Relio with that provider. */
    providers: { google: google !== null, dropboxAddress: dropbox ? dropboxAddress(dropbox.id) : null },
    report: await backupReport(backupStateDir(), view, keysNoted),
  }
  const backup = await backupState(backupStateDir(), new Date(), view.inEnv || view.destination !== null)
  return { aiServices, reader: aiServices.find(s => s.inUse) ?? null, lastDocumentCheck: checked, backup, offsite }
})
