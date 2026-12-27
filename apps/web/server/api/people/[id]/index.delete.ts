import { getDb } from '../../../../db/client'
import { removePerson } from '../../../services/people'
import { settleEveryone } from '../../../services/statements'

export default defineEventHandler(async (event) => {
  await removePerson(getDb(), idOf(event))
  // Without a child, education insurance that was only suggested no longer counts.
  await settleEveryone(getDb())
  return { ok: true }
})
