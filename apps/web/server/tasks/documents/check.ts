import { getDb } from '../../../db/client'
import { checkDocuments } from '../../services/documents'
import { setSetting } from '../../services/settings'

export default defineTask({
  meta: { name: 'documents:check', description: 'Compare every stored document with its hash' },
  async run() {
    const result = await checkDocuments(getDb(), vault())
    await setSetting(getDb(), 'lastDocumentCheck', new Date().toISOString())
    console.info(`documents: checked ${result.checked}, damaged ${result.damaged}, unknown files ${result.unknown}`)
    return { result }
  },
})
