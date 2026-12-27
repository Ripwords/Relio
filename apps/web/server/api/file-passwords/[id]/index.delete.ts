import { getDb } from '../../../../db/client'
import { removeFilePassword } from '../../../services/file-passwords'

export default defineEventHandler(async (event) => {
  await removeFilePassword(getDb(), queryOf(event, zOwner).personId, idOf(event))
  return { ok: true }
})
