import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { leaveUnread } from '../../../services/read-outcome'

const Body = z.object({ left: z.boolean() })

/** Says a document with no pay on it is fine as it is, or takes that back. */
export default defineEventHandler(async (event) => {
  await leaveUnread(getDb(), idOf(event), (await bodyOf(event, Body)).left)
  return { ok: true }
})
