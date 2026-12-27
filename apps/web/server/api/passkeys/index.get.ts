import { getDb } from '../../../db/client'
import { listPasskeys } from '../../services/passkeys'

export default defineEventHandler(async (event) => {
  const session = sessionOf(event)
  return (await listPasskeys(getDb())).map(p => ({ ...p, current: session.how === 'passkey' && session.who === p.id }))
})
