import { inArray } from 'drizzle-orm'
import { z } from 'zod'
import { getDb } from '../../../db/client'
import { mailFinds } from '../../../db/schema'
import { found } from '../../services/common'
import type { KeepInput } from '../../services/job-kinds'

const Body = z.object({ ids: zIds, thisYear: zYear.nullish() })

/** Starts keeping these emails and answers at once. The server keeps them one at a time, whoever is still looking. */
export default defineEventHandler(async (event) => {
  const { ids, thisYear } = await bodyOf(event, Body)
  const [first] = await getDb().select({ personId: mailFinds.personId }).from(mailFinds).where(inArray(mailFinds.id, ids)).limit(1)
  const input: KeepInput = { ids: [...new Set(ids)], thisYear: thisYear ?? null }
  return jobs().add('keep-emails', found(first, 'email').personId, input, { total: input.ids.length })
})
