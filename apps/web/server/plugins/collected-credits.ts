import { getDb } from '../../db/client'
import { dropCollectedCredits } from '../services/collected-credits'
import { describeError } from '../utils/describe-error'
import { encryptionKey } from '../utils/secrets'

/** Takes off the email list, once, the money received that the mailbox checks used to collect. A failure never keeps the server from starting: it is tried at the next start. */
export default defineNitroPlugin(() => {
  const failed = (error: unknown) => console.error(`[mail] money received that was collected is still listed\n${describeError(error)}`)
  try {
    dropCollectedCredits(getDb(), encryptionKey()).then((n) => { if (n) console.info(`mail: took ${n} collected notices of money received off the list`) }).catch(failed)
  }
  catch (error) { failed(error) }
})
