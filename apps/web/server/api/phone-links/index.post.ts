import { z } from 'zod'
import { getDb } from '../../../db/client'
import { phoneAddress, phoneUrl } from '../../../shared/phone-link'
import { refuse } from '../../services/common'
import { openPhoneLink } from '../../services/phone-links'
import { signInConfig } from '../../utils/sign-in-config'

const Body = z.object({ personId: zId, year: zYear, /** The address this browser has Relio open at. */ origin: z.string().max(300) })

/** Opens a link for a phone to scan. The address is given once, here, and only to someone signed in. */
export default defineEventHandler(async (event) => {
  const { personId, year, origin } = await bodyOf(event, Body)
  const address = phoneAddress(signInConfig().publicOrigin, origin)
  if ('problem' in address) throw refuse(address.problem)
  const { id, token } = await openPhoneLink(getDb(), { personId, year })
  return { id, url: phoneUrl(address.origin, token) }
})
