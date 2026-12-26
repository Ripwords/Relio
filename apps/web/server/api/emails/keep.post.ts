import { z } from 'zod'
import { getDb } from '../../../db/client'
import { withMail } from '../../lib/mail'
import { serviceInUse } from '../../services/ai-services'
import { todayInMalaysia } from '../../services/common'
import { keepFinds } from '../../services/mailboxes'

const Body = z.object({ ids: zIds })

export default defineEventHandler(async (event) => {
  const { ids } = await bodyOf(event, Body)
  const reads = await serviceInUse(getDb(), encryptionKey()) !== null
  return keepFinds(getDb(), vault(), ids, { withMail, reads, today: todayInMalaysia() })
})
