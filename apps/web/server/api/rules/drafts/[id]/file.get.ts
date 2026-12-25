import { getDb } from '../../../../../db/client'
import { draftFile } from '../../../../services/rule-updates'

export default defineEventHandler(async (event) => {
  const file = await draftFile(getDb(), encryptionKey(), idOf(event))
  setHeader(event, 'Content-Type', 'application/json')
  setHeader(event, 'Content-Disposition', `attachment; filename="relio-rules-${file.year}-${file.document.sha256.slice(0, 8)}.json"`)
  return `${JSON.stringify(file, null, 2)}\n`
})
