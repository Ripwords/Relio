import { getDb } from '../../../../db/client'
import { removePasskey } from '../../../services/passkeys'

export default defineEventHandler(async (event) => {
  const id = idOf(event)
  const session = sessionOf(event)
  await removePasskey(getDb(), id)
  // Whoever signed in with it is signed out by this, on every device.
  const signedOut = session.how === 'passkey' && session.who === id
  if (signedOut) deleteCookie(event, 'session', { path: '/' })
  return { ok: true, signedOut }
})
