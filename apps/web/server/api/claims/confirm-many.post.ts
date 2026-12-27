import { z } from 'zod'
import { getDb } from '../../../db/client'
import { confirmMany } from '../../services/claims'

const Body = z.object({ personId: zId, claimIds: zIds }).strict()

export default defineEventHandler(async (event) => {
  const { personId, claimIds } = await bodyOf(event, Body)
  return confirmMany(getDb(), personId, claimIds)
})
