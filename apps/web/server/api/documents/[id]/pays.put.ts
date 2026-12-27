import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { answerPays } from '../../../services/statements'

const Body = z.object({ pays: z.boolean().nullable() }).strict()

/** Whether the person pays for the policies on a statement issued to someone else. Null forgets the answer. */
export default defineEventHandler(async (event) => {
  const { pays } = await bodyOf(event, Body)
  await answerPays(getDb(), idOf(event), pays)
  return { ok: true }
})
