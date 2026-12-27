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
    backupTest: async () => (await offsiteView(getDb(), backupStateDir(), process.env)).destination?.test ?? null,
  }))
  return made
}
