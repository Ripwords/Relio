import { z } from 'zod'
import { getDb } from '../../../db/client'
import { saveChange } from '../../services/rule-edits'

export default defineEventHandler(async (event) => {
  const { year, change, source } = await bodyOf(event, z.object({ year: zYear, change: zRuleChange, source: z.string().trim().max(500).optional() }))
  return saveChange(getDb(), year, change, source)
})
