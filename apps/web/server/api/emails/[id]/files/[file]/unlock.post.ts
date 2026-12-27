import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../../../../../../db/client'
import { mailFinds } from '../../../../../../db/schema'
import { withMail } from '../../../../../lib/mail'
import { todayInMalaysia } from '../../../../../services/common'
import { unlockFile } from '../../../../../services/mailboxes'
import { readWhatOpens } from '../../../../../services/reading'

const Body = z.object({ password: zFilePassword })

export default defineEventHandler(async (event) => {
  const { password } = await bodyOf(event, Body)
  const db = getDb()
  const files = await unlockFile(db, encryptionKey(), idOf(event), fileNumberOf(event), password, withMail)
  // The same password often opens files kept earlier, while it was unknown. They are read now, on this server only.
  const [find] = await db.select({ personId: mailFinds.personId }).from(mailFinds).where(eq(mailFinds.id, idOf(event)))
  if (find) await readWhatOpens(db, vault(), find.personId, password, todayInMalaysia())
  return files
})
