import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { setDistinct } from '../../../services/documents'

const Body = z.object({ otherIds: z.array(zId).min(1).max(50), different: z.boolean() }).strict()

/**
 * Remembers, or forgets again, that this document and each of the others that look like it are different bills, in one step.
 * `created` is the pairs that were new, which is all that undoing this may forget. It is empty when forgetting.
 */
export default defineEventHandler(async (event) => {
  const { otherIds, different } = await bodyOf(event, Body)
  const id = idOf(event)
  return { ok: true, created: await setDistinct(getDb(), otherIds.map(other => ({ a: id, b: other })), different) }
})
