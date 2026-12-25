import { getDb } from '../../../../db/client'
import { removePerson } from '../../../services/people'

export default defineEventHandler(async (event) => {
  await removePerson(getDb(), idOf(event))
  return { ok: true }
})
