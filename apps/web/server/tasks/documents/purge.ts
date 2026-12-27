import { getDb } from '../../../db/client'
import { purgeDocuments } from '../../services/documents'
import { forgetRemovedPasswords } from '../../services/file-passwords'
import { forgetFinds } from '../../services/mailboxes'

export default defineTask({
  meta: { name: 'documents:purge', description: 'Delete documents that have been in the bin for 30 days, what is left of emails dealt with as long ago, and file passwords that were removed' },
  run: () => withSafeErrors(async () => {
    const purged = await purgeDocuments(getDb(), vault())
    await forgetFinds(getDb(), new Date())
    await forgetRemovedPasswords(getDb(), new Date())
    console.info(`documents: deleted ${purged} from the bin`)
    return { result: purged }
  }),
})
