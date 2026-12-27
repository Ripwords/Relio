import { runBackup } from '../services/backup-control'
import { setTimeout as wait } from 'node:timers/promises'
import { getDb } from '../../db/client'
import { askForProposalsWith, askWith } from '../lib/ask-model'
import { judgeMailWith } from '../lib/judge-mail'
import { withMail } from '../lib/mail'
import { serviceById, serviceInUse } from '../services/ai-services'
import { todayInMalaysia } from '../services/common'
import { jobKinds } from '../services/job-kinds'
import { createJobs, type Jobs } from '../services/jobs'
import { offsiteView } from '../services/offsite'

let made: Jobs | undefined

/** The work this server goes on with after a request has ended. One for the whole server. */
export function jobs(): Jobs {
  made ??= createJobs(getDb(), encryptionKey(), jobKinds(getDb(), {
    vault: vault(), withMail, today: todayInMalaysia, wait: ms => wait(ms),
    service: id => id ? serviceById(getDb(), encryptionKey(), id) : serviceInUse(getDb(), encryptionKey()),
    ask: service => askWith(service), judge: service => judgeMailWith(service), proposals: service => askForProposalsWith(service),
    authorize: authorizeOffsite,
    backupRun: mode => runBackup(backupStateDir(), encryptionKey(), mode),
    backupTest: async () => {
      const { destination, last, run } = await offsiteView(getDb(), backupStateDir(), process.env)
      if (!destination || destination.test.state !== 'ok') return destination?.test ?? null
      const tested = Date.parse(destination.test.at)
      if (run && Date.parse(run.finishedAt) >= tested) {
        return run.offsite === 'ok' ? { state: 'copied' } : { state: 'copyFailed', problem: run.problem ?? 'other' }
      }
      if (!last || Date.parse(last.at) < Date.parse(destination.connectedAt) || run?.offsite === 'failed') return { state: 'copying' }
      return destination.test
    },
  }))
  return made
}
