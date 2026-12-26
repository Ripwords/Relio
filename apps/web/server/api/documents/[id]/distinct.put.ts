import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { forgetDistinct, markDistinct } from '../../../services/documents'

const Body = z.object({ otherId: zId, different: z.boolean() }).strict()

/** Remembers, or forgets again, that this document and another that looks like it are different bills. */
export default defineEventHandler(async (event) => {
  const { otherId, different } = await bodyOf(event, Body)
  await (different ? markDistinct : forgetDistinct)(getDb(), idOf(event), otherId)
  return { ok: true }
})
