import { getDb } from '../../../../db/client'
import { removeSource } from '../../../services/income'

export default defineEventHandler(async (event) => {
  await removeSource(getDb(), idOf(event))
  return { ok: true }
})
