import { getDb } from '../../../db/client'
import { disconnect } from '../../services/offsite'

export default defineEventHandler(async () => {
  await disconnect(getDb())
  return { ok: true }
})
