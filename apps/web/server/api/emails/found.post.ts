import { z } from 'zod'
import { getDb } from '../../../db/client'
import { withMail } from '../../lib/mail'
import { serviceInUse } from '../../services/ai-services'
import { todayInMalaysia } from '../../services/common'
import { keepFound, MOST_FOUND } from '../../services/mail-search'

const Ref = z.object({ mailboxId: zId, folder: z.string().min(1).max(1000), uid: z.number().int().positive(), uidValidity: z.string().min(1).max(40) })
const Body = z.object({ person: zId, refs: z.array(Ref).min(1).max(MOST_FOUND), pay: z.boolean() })

export default defineEventHandler(async (event) => {
  const { person, refs, pay } = await bodyOf(event, Body)
  const reads = await serviceInUse(getDb(), encryptionKey()) !== null
  return keepFound(getDb(), vault(), person, refs, pay, { withMail, reads, today: todayInMalaysia() })
})
