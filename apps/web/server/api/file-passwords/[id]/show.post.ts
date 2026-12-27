import { getDb } from '../../../../db/client'
import { showFilePassword } from '../../../services/file-passwords'

/** The only route that sends a saved password, and only the one asked for. */
export default defineEventHandler(async (event) => {
  const { personId } = await bodyOf(event, zOwner)
  setResponseHeader(event, 'Cache-Control', 'no-store')
  return { password: await showFilePassword(getDb(), encryptionKey(), personId, idOf(event)) }
})
