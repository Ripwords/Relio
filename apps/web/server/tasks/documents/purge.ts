import { getDb } from '../../../db/client'
import { purgeDocuments } from '../../services/documents'
import { forgetRemovedPasswords } from '../../services/file-passwords'
import { purgeRemovedSources } from '../../services/income'
import { forgetFinds } from '../../services/mailboxes'

export default defineTask({
  meta: { name: 'documents:purge', description: 'Delete documents that have been in the bin for 30 days, what is left of emails dealt with as long ago, file passwords that were removed, and income removed 30 days ago' },
  run: () => withSafeErrors(async () => {
    const purged = await purgeDocuments(getDb(), vault())
    await forgetFinds(getDb(), new Date())
    await forgetRemovedPasswords(getDb(), new Date())
    await purgeRemovedSources(getDb(), new Date())
    await jobs().forget(new Date())
    console.info(`documents: deleted ${purged} from the bin`)
    return { result: purged }
  }),
})
