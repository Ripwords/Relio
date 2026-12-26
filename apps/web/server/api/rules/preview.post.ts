import { z } from 'zod'
import { getDb } from '../../../db/client'
import { previewChange } from '../../services/rule-edits'

export default defineEventHandler(async (event) => {
  const { year, change } = await bodyOf(event, z.object({ year: zYear, change: zRuleChange }))
  return previewChange(getDb(), year, change)
})
