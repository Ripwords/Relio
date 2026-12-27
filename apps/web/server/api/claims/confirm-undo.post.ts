import { claimants } from '@relio/tax-rules'
import { z } from 'zod'
import { getDb } from '../../../db/client'
import { undoConfirmed } from '../../services/claims'

const who = { claimant: z.enum(claimants).nullable(), childId: zId.nullable() }
const Confirmed = z.object({ id: zId, code: z.string().max(60), amountSen: zSen, ...who, note: z.string().max(500).nullable(), was: z.object({ ...who, answeredAmong: z.array(z.string().max(60)).max(200).nullable() }).strict() }).strict()
const Body = z.object({ personId: zId, confirmed: z.array(Confirmed).min(1).max(500) }).strict()

export default defineEventHandler(async (event) => {
  const { personId, confirmed } = await bodyOf(event, Body)
  return undoConfirmed(getDb(), personId, confirmed)
})
