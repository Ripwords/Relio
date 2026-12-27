import { PASSKEY_TICKET_TTL_S, authenticationOptions } from '../../../services/passkeys'
import { refuse } from '../../../services/common'
import { signInConfig } from '../../../utils/sign-in-config'

export default defineEventHandler(async (event) => {
  const { passkeys } = signInConfig()
  if (passkeys.state !== 'on') throw refuse('Passkeys are not set up here. Sign in with the password.', 409)
  const { options, ticket } = await authenticationOptions(passkeys)
  setTicket(event, 'passkey_use', ticket, '/api/auth/passkey', PASSKEY_TICKET_TTL_S)
  return options
})
