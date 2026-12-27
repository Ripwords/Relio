import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { linkProof } from '../../../services/proof'

const Body = z.union([z.object({ claimId: zId }).strict(), z.object({ sourceId: zId }).strict(), z.object({ eventId: zId }).strict()])

/** Uses a document as proof for a claim, an income, or one payment or cost. `replaced`: the incomes a payslip or EA form was taken off to go here. */
export default defineEventHandler(async (event) => {
  const id = idOf(event)
  const target = await bodyOf(event, Body)
  const { replaced } = await getDb().transaction(tx => linkProof(tx, id, target))
  return { ok: true, replaced }
})
