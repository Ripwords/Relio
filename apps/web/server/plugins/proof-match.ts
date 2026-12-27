import { getDb } from '../../db/client'
import { matchEveryone, matchProofs, taxpayerIds } from '../services/proof'
import { describeError } from '../utils/describe-error'
import { encryptionKey } from '../utils/secrets'

/**
 * Keeps every payment, cost and claim linked to its document when there is exactly one that is certainly its proof.
 * Once as the server starts, over what is already kept, and again after each change, before the answer goes back, so the page that
 * reloads already shows it. It only ever adds evidence, so a failure is logged and never fails the change that was made.
 */
export default defineNitroPlugin((nitro) => {
  const failed = (error: unknown) => console.error(`[proof] documents were not matched to figures\n${describeError(error)}`)
  try {
    matchEveryone(getDb(), encryptionKey())
      // Counts only: nothing a document or a person says.
      .then(({ before, after, linked }) => console.info(`proof: linked ${linked} automatically at start. before ${JSON.stringify(before)} after ${JSON.stringify(after)}`))
      .catch(failed)
  }
  catch (error) { failed(error) }
  nitro.hooks.hook('beforeResponse', async (event) => {
    if (event.method === 'GET' || event.method === 'HEAD' || !event.path.startsWith('/api/') || !event.context.session) return
    try {
      const db = getDb()
      for (const id of await taxpayerIds(db)) await matchProofs(db, encryptionKey(), id)
    }
    catch (error) { failed(error) }
  })
})
