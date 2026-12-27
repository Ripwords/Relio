import { z } from 'zod'
import { getDb } from '../../../db/client'
import { keepWho } from '../../services/claims'

const Body = z.object({ personId: zId, year: zYear }).strict()

/** Leaves the year's confirmed claims for the person themselves, and stops saying they could be for a spouse or a child. Returns what it marked, for Undo. */
export default defineEventHandler(async (event) => {
  const { personId, year } = await bodyOf(event, Body)
  return { kept: await keepWho(getDb(), personId, year) }
})
