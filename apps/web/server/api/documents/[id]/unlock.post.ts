import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { todayInMalaysia } from '../../../services/common'
import { unlockDocument } from '../../../services/reading'

const Body = z.object({ password: zFilePassword })

export default defineEventHandler(async (event) => {
  await unlockDocument(getDb(), vault(), idOf(event), (await bodyOf(event, Body)).password, todayInMalaysia())
  return { ok: true }
})
