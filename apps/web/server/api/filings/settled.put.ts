import { z } from 'zod'
import { getDb } from '../../../db/client'
import { settle } from '../../services/settling'

const Body = z.object({ personId: zId, year: zYear, version: z.number().int().positive(), settled: z.boolean() })

export default defineEventHandler(async (event) => {
  await settle(getDb(), await bodyOf(event, Body))
  return { ok: true }
})
