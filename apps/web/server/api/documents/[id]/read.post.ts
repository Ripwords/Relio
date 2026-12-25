import { getDb } from '../../../../db/client'
import { ReadingFailed, askAnthropic } from '../../../lib/ask-model'
import { todayInMalaysia } from '../../../services/common'
import { readWithProvider } from '../../../services/reading'
import { providerKey } from '../../../services/settings'

export default defineEventHandler(async (event) => {
  const db = getDb()
  const key = await providerKey(db, encryptionKey())
  if (!key) throw createError({ statusCode: 409, statusMessage: 'Reading receipts is off. Turn it on in Settings.' })
  try { return await readWithProvider(db, vault(), idOf(event), askAnthropic(key), todayInMalaysia()) }
  catch (error) {
    if (error instanceof ReadingFailed) throw createError({ statusCode: 502, statusMessage: error.message })
    throw error
  }
})
