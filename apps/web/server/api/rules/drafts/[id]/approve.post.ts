import { z } from 'zod'
import { getDb } from '../../../../../db/client'
import { approveDraft } from '../../../../services/rule-updates'

const Body = z.object({ leaveOut: z.array(z.number().int().nonnegative()).max(100) })

export default defineEventHandler(async (event) => {
  await approveDraft(getDb(), encryptionKey(), idOf(event), (await bodyOf(event, Body)).leaveOut)
  return { ok: true }
})
