import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { linkToClaim, linkToSource } from '../../../services/documents'

const Body = z.union([z.object({ claimId: zId }).strict(), z.object({ sourceId: zId }).strict()])

export default defineEventHandler(async (event) => {
  const id = idOf(event)
  const target = await bodyOf(event, Body)
  await getDb().transaction(tx => 'claimId' in target ? linkToClaim(tx, id, target.claimId) : linkToSource(tx, id, target.sourceId))
  return { ok: true }
})
