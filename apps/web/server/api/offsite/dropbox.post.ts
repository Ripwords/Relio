import { z } from 'zod'
import { exchangeDropboxCode, postForm } from '../../lib/offsite-sign-in'
import { clientFor, dropboxSettings } from '../../services/offsite'

const Body = z.object({ code: z.string().trim().min(1).max(500).regex(/^[\x21-\x7E]+$/) })

export default defineEventHandler(async (event) => {
  const app = clientFor(process.env, 'dropbox')
  const { code } = await bodyOf(event, Body)
  await connectOffsite({ provider: 'dropbox', detail: null, settings: dropboxSettings(app, await exchangeDropboxCode(postForm, app, code), new Date()) })
  return { ok: true }
})
