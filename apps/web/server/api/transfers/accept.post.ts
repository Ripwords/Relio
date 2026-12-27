import { z } from 'zod'
import { getDb } from '../../../db/client'
import { acceptTransfers } from '../../services/transfers'

const Body = z.object({ personId: zId, documentIds: zIds, choice: zTransferChoice.optional() }).strict()

export default defineEventHandler(async (event) => {
  const { personId, documentIds, choice } = await bodyOf(event, Body)
  return acceptTransfers(getDb(), personId, documentIds, choice)
})
