import { z } from 'zod'
import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { fileYear } from '../../services/filing'

const Body = z.object({ personId: zId, year: zYear, filedOn: zDate, type: z.enum(['separate', 'joint', 'jointWithSpouse']) })

export default defineEventHandler(async (event) => {
  await fileYear(getDb(), await bodyOf(event, Body), todayInMalaysia())
  return { ok: true }
})
