import { getDb } from '../../../../db/client'
import { restoreFilePassword } from '../../../services/file-passwords'

export default defineEventHandler(async (event) => {
  await restoreFilePassword(getDb(), (await bodyOf(event, zOwner)).personId, idOf(event))
  return { ok: true }
})
