import { z } from 'zod'
import { getDb } from '../../../db/client'
import { answerPayer, forgetPayer } from '../../services/transfers'

const Body = z.object({ personId: zId, payerKey: z.string().trim().min(1).max(200), payerName: zName, choice: zTransferChoice.nullable() }).strict()

/** Remembers what money from one payer is, or forgets it when `choice` is null. Nothing is counted by this. */
export default defineEventHandler(async (event) => {
  const { personId, payerKey, payerName, choice } = await bodyOf(event, Body)
  if (choice) await answerPayer(getDb(), personId, payerKey, payerName, choice)
  else await forgetPayer(getDb(), personId, payerKey)
  return { ok: true }
})
