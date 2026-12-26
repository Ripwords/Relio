import { z } from 'zod'
import { getDb } from '../../../../../../db/client'
import { saveInstalments } from '../../../../../services/people'

const Body = z.object({ sen: zSen.nullable() })

export default defineEventHandler(async (event) => {
  await saveInstalments(getDb(), idOf(event), yearParam(event), (await bodyOf(event, Body)).sen)
  return { ok: true }
})
