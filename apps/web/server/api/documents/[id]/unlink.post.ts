import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { unlinkProof } from '../../../services/proof'

const Body = z.union([z.object({ claimId: zId }).strict(), z.object({ sourceId: zId }).strict(), z.object({ eventId: zId }).strict()])

/** Takes a document off as proof. What it returns is handed back to undo it. */
export default defineEventHandler(async event => unlinkProof(getDb(), idOf(event), await bodyOf(event, Body)))
