import { z } from 'zod'
import { getDb } from '../../../db/client'
import { markRulesSeen } from '../../services/rule-updates'

const Body = z.object({ year: zYear, revision: z.number().int().positive() })

export default defineEventHandler(async (event) => {
  const { year, revision } = await bodyOf(event, Body)
  await markRulesSeen(getDb(), year, revision)
  return { ok: true }
})
