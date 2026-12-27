import { z } from 'zod'
import { getDb } from '../../../db/client'
import { backupSchedule } from '../../services/backup-status'
import { refuse } from '../../services/common'
import { setSetting } from '../../services/settings'

export default defineEventHandler(async event => {
  const { saved } = await bodyOf(event, z.object({ saved: z.boolean().default(true) }).default({}))
  const schedule = await backupSchedule(backupStateDir())
  if (!schedule) throw refuse('Start the updated backup service, then try again.', 409)
  await setSetting(getDb(), 'offsiteKeysNoted', saved ? schedule.revision : null)
  return { ok: true }
})
