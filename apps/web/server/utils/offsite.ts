import { setTimeout as wait } from 'node:timers/promises'
import { getDb } from '../../db/client'
import { createGoogleSignIn, exchangeDropboxCode, postForm, type GoogleShown } from '../lib/offsite-sign-in'
import { clientFor, connect, dropboxSettings, googleSettings, offsiteInEnv, type NewDestination } from '../services/offsite'
import { refuse } from '../services/common'
import type { ConnectInput } from '../services/job-kinds'
import type { Running } from '../services/jobs'

let shown: GoogleShown | null = null
export const googleChallenge = () => shown

export async function connectOffsite(destination: NewDestination): Promise<void> {
  if (offsiteInEnv(process.env)) throw refuse('Change the storage in the server’s .env file.', 409)
  await connect(getDb(), encryptionKey(), destination)
}

/** The device sign-in stays in server memory, even after the page that started it closes. */
export async function authorizeOffsite(job: Running<ConnectInput, never, null>) {
  const input = job.input
  const client = clientFor(process.env, input.provider)
  if (input.provider === 'dropbox') {
    const token = await exchangeDropboxCode(postForm, client, input.code)
    if (await job.stopping()) return
    await connectOffsite({ provider: 'dropbox', detail: null, settings: dropboxSettings(client, token, new Date()) })
  }
  else {
    const signIn = createGoogleSignIn(postForm)
    try {
      shown = await signIn.start(client)
      await job.progress({ stage: 'code' })
      let interval = shown.interval
      while (!await job.stopping()) {
        await wait(interval * 1000)
        const answer = await signIn.poll()
        if (answer.state === 'pending') { interval = answer.interval; continue }
        if (answer.state !== 'approved') throw refuse('Google sign-in ended. Request a new code in Backup.')
        if (await job.stopping()) return
        await connectOffsite({ provider: 'google', detail: null, settings: googleSettings(client, answer.token, new Date()) })
        break
      }
      if (await job.stopping()) return
    }
    finally { shown = null }
  }
  await jobs().add('backup-test', null, {})
}
