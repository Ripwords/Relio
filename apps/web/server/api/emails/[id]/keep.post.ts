import { getDb } from '../../../../db/client'
import { askWith } from '../../../lib/ask-model'
import { withMail } from '../../../lib/mail'
import { serviceInUse } from '../../../services/ai-services'
import { todayInMalaysia } from '../../../services/common'
import { keepFind } from '../../../services/mailboxes'

export default defineEventHandler(async (event) => {
  const service = await serviceInUse(getDb(), encryptionKey())
  return keepFind(getDb(), vault(), idOf(event), { withMail, ask: service && askWith(service), today: todayInMalaysia() })
})
