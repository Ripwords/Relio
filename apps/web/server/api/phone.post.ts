import { getDb } from '../../db/client'
import { extensionOf, sniff } from '../lib/sniff'
import { todayInMalaysia } from '../services/common'
import { MAX_BYTES } from '../services/documents'
import { usePhoneKey } from '../services/phone-keys'
import { addDocument } from '../services/reading'
import { defaultYear } from '../services/year'
import { describeError } from '../utils/describe-error'
import { createLoginLimiter } from '../utils/login-rate-limit'
import { readLimited } from '../utils/read-limited'

const limiter = createLoginLimiter({ max: 10, windowMs: 15 * 60 * 1000 })
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', minute: '2-digit' })

/** Adds one photo or PDF for the person whose key came with it. The phone shows the answer as it is written. */
export default defineEventHandler(async (event) => {
  const say = (status: number, sentence: string): string => {
    setResponseStatus(event, status)
    setResponseHeader(event, 'Content-Type', 'text/plain; charset=utf-8')
    return sentence
  }
  try {
    const from = getRequestIP(event) ?? 'unknown'
    const retryAfterS = limiter.retryAfterS(from)
    if (retryAfterS !== null) {
      setResponseHeader(event, 'Retry-After', retryAfterS)
      return say(429, 'Too many attempts. Try again in 15 minutes.')
    }
    // Counted before the key is looked up, so guesses sent together cannot all get past the limit.
    limiter.fail(from)
    const db = getDb()
    const personId = await usePhoneKey(db, getHeader(event, 'relio-key') ?? '')
    if (!personId) return say(401, 'This key does not work. Make a new one in Relio, under Settings.')
    limiter.reset(from)

    const bytes = await readLimited(event.node.req, MAX_BYTES)
    if (!bytes) return say(413, 'This file is larger than 25 MB.')
    if (!bytes.length) return say(400, 'No file arrived. Share a photo or PDF.')
    const mime = sniff(bytes)
    const now = new Date()
    const today = todayInMalaysia(now)
    const fileName = `From phone ${today} ${clock.format(now).replace(':', '.')}${mime ? `.${extensionOf[mime]}` : ''}`
    await addDocument(db, vault(), { personId, year: await defaultYear(db, personId, today), fileName, bytes }, today)
    // The same for a copy, so the key cannot be used to find out what is kept here.
    return say(200, 'Saved to Relio.')
  }
  catch (error) {
    if (isError(error) && error.statusCode < 500) return say(error.statusCode, error.message)
    console.error(`[phone] a file could not be saved\n${describeError(error)}`)
    return say(500, 'Relio could not save this. Try again.')
  }
})
