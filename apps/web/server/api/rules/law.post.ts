import { z } from 'zod'
import { getDb } from '../../../db/client'
import { reviewLaw } from '../../services/rule-law'

const Body = z.object({ year: zYear, token: z.string().length(12), confirm: z.boolean() })

export default defineEventHandler(async (event) => {
  const { year, token, confirm } = await bodyOf(event, Body)
  await reviewLaw(getDb(), year, token, confirm)
  return { ok: true }
})
