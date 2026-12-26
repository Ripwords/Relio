import { z } from 'zod'
import { getDb } from '../../../db/client'
import { setDistinct } from '../../services/documents'

// Twelve payslips for one month would be 66 pairs. Nothing real comes near that.
const Body = z.object({ pairs: z.array(z.object({ a: zId, b: zId }).strict()).min(1).max(66), different: z.boolean() }).strict()

/**
 * Remembers, or forgets again, that each pair of documents is two different ones, in one step. It settles a month of payslips that may be one read twice.
 * `created` is the pairs that were new, which is all that undoing this may forget. It is empty when forgetting.
 */
export default defineEventHandler(async (event) => {
  const { pairs, different } = await bodyOf(event, Body)
  return { ok: true, created: await setDistinct(getDb(), pairs, different) }
})
