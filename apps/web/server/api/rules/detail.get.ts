import { z } from 'zod'
import { getDb } from '../../../db/client'
import { ruleDetail } from '../../services/rule-edits'

export default defineEventHandler((event) => {
  const { year, target } = queryOf(event, z.object({ year: zYear, target: zTarget }))
  return ruleDetail(getDb(), year, target)
})
