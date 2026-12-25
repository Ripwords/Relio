import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { savePriorClaims } from '../../../services/people'

const Body = z.object({ code: z.string().max(60), years: z.array(zYear).max(30) })

export default defineEventHandler(async (event) => {
  const { code, years } = await bodyOf(event, Body)
  await savePriorClaims(getDb(), idOf(event), code, years)
  return { ok: true }
})
