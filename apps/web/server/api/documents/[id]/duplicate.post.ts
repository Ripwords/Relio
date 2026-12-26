import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { binDuplicate } from '../../../services/documents'

const Body = z.object({ keptId: zId }).strict()

/** This copy goes to the bin because the other one is kept. Answers with what to send back to undo it. */
export default defineEventHandler(async event => binDuplicate(getDb(), idOf(event), (await bodyOf(event, Body)).keptId))
