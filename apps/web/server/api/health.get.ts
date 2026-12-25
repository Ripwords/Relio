import { sql } from 'drizzle-orm'
import { getDb } from '../../db/client'

export default defineEventHandler(async () => {
  await getDb().execute(sql`select 1`)
  return { ok: true }
})
