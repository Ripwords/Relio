import { z } from 'zod'

const Body = z.object({ code: z.string().trim().min(1).max(500).regex(/^[\x21-\x7E]+$/) })
export default defineEventHandler(async event => {
  const { code } = await bodyOf(event, Body)
  return jobs().add('backup-connect', null, { provider: 'dropbox', code }, { key: 'dropbox' })
})
