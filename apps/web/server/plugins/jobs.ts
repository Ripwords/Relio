import { getDb } from '../../db/client'
import { releaseMailboxes } from '../services/mailboxes'
import { describeError } from '../utils/describe-error'
import { initialiseSchedule, queueWatch } from '../services/rule-watch'
import { jobs } from '../utils/jobs'

/**
 * Takes up what was running when the server last stopped: each job goes on after the items it had finished, or ends with Try again.
 * A failure here never keeps the server from starting. When the server closes, nothing more is written, so the next start finds it all as it stood.
 */
export default defineNitroPlugin((nitro) => {
  const failed = (error: unknown) => console.error(`[jobs] what was running before the restart was not taken up\n${describeError(error)}`)
  try {
    const all = jobs()
    nitro.hooks.hook('close', () => all.halt())
    releaseMailboxes(getDb()).then(() => initialiseSchedule(getDb())).then(() => all.recover())
      .then(({ resumed, failed: ended }) => { if (resumed || ended) console.info(`jobs: after the restart, ${resumed} went on and ${ended} ended`) })
      .then(() => queueWatch(getDb(), all)).catch(failed)
  }
  catch (error) { failed(error) }
})
