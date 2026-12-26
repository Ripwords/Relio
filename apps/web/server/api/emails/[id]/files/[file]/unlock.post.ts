import { z } from 'zod'
import { getDb } from '../../../../../../db/client'
import { withMail } from '../../../../../lib/mail'
import { unlockFile } from '../../../../../services/mailboxes'

const Body = z.object({ password: zFilePassword })

export default defineEventHandler(async (event) => {
  const { password } = await bodyOf(event, Body)
  return unlockFile(getDb(), encryptionKey(), idOf(event), fileNumberOf(event), password, withMail)
})
