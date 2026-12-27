import { z } from 'zod'

export default defineEventHandler(async event => {
  const input = await bodyOf(event, z.object({ mode: z.enum(['backup', 'read']) }))
  return jobs().add('backup-run', null, input)
})
