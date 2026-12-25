import { z } from 'zod'
import { getDb } from '../../../db/client'
import { addHold } from '../../services/retention'

const Body = z.object({ personId: zId, year: zYear, reason: z.enum(['audit', 'property', 'other']), note: zNote })

export default defineEventHandler(async event => ({ id: (await addHold(getDb(), await bodyOf(event, Body))).id }))
