import { getDb } from '../../../db/client'
import { refuse } from '../../services/common'
import { PASSKEY_TICKET_TTL_S, registrationOptions } from '../../services/passkeys'
import { signInConfig } from '../../utils/sign-in-config'

export default defineEventHandler(async (event) => {
  const { passkeys } = signInConfig()
  if (passkeys.state !== 'on') throw refuse('Passkeys need Relio to be opened at an https address.', 409)
  const { options, ticket } = await registrationOptions(getDb(), passkeys)
  setTicket(event, 'passkey_add', ticket, '/api/passkeys', PASSKEY_TICKET_TTL_S)
  return options
})
