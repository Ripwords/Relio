import { getDb } from '../../../db/client'
import { requestTest } from '../../services/offsite'

/** Asks the backup container to send a test file. After a good one it also retries a failed copy. */
export default defineEventHandler(async () => {
  await requestTest(getDb())
  return { ok: true }
})
