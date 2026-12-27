import { getDb } from '../../../db/client'
import { LINK_ENDED } from '../../../shared/phone-link'
import { refuse } from '../../services/common'
import { checkPhoneLink } from '../../services/phone-links'
import { linkTokenOf } from '../../utils/phone-link'

/** Whether the link a phone scanned still works. No sign-in: the link is the only way in, and this tells it nothing else. */
export default defineEventHandler(async (event) => {
  const room = await checkPhoneLink(getDb(), linkTokenOf(event))
  if (!room) throw refuse(LINK_ENDED, 410)
  return room
})
