import { getDb } from '../../../db/client'
import { purgeDocuments } from '../../services/documents'

export default defineTask({
  meta: { name: 'documents:purge', description: 'Delete documents that have been in the bin for 30 days' },
  run: () => withSafeErrors(async () => {
    const purged = await purgeDocuments(getDb(), vault())
    console.info(`documents: deleted ${purged} from the bin`)
    return { result: purged }
  }),
})
