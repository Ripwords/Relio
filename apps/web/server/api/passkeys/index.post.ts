import { z } from 'zod'
import { getDb } from '../../../db/client'
import { refuse } from '../../services/common'
import { addPasskey } from '../../services/passkeys'
import { signInConfig } from '../../utils/sign-in-config'

const Body = z.object({ name: zName, response: z.unknown() })

export default defineEventHandler(async (event) => {
  const { passkeys } = signInConfig()
  if (passkeys.state !== 'on') throw refuse('Passkeys need Relio to be opened at an https address.', 409)
  const { name, response } = await bodyOf(event, Body)
  const ticket = getCookie(event, 'passkey_add')
  deleteCookie(event, 'passkey_add', { path: '/api/passkeys' })
  return addPasskey(getDb(), passkeys, { name, response, ticket })
})
