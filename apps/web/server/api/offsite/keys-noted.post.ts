import { getDb } from '../../../db/client'
import { setSetting } from '../../services/settings'

/** The reminder about the two keys is shown until someone says they have them. */
export default defineEventHandler(async () => {
  await setSetting(getDb(), 'offsiteKeysNoted', 'yes')
  return { ok: true }
})
