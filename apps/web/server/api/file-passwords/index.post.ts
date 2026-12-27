import { z } from 'zod'
import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { addFilePassword } from '../../services/file-passwords'
import { readWhatOpens } from '../../services/reading'

const Body = z.object({ personId: zId, password: zFilePassword })

export default defineEventHandler(async (event) => {
  const { personId, password } = await bodyOf(event, Body)
  const added = await addFilePassword(getDb(), encryptionKey(), personId, password)
  // Files kept while this password was unknown are read now, on this server only.
  if (added) await readWhatOpens(getDb(), vault(), personId, password, todayInMalaysia())
  return { added }
})
