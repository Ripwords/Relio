import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { useService } from '../../../services/ai-services'

export default defineEventHandler(async (event) => {
  await useService(getDb(), (await bodyOf(event, z.object({ id: zId.nullable() }))).id)
  return { ok: true }
})
