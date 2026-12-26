import { z } from 'zod'
import { getDb } from '../../../db/client'
import { claimRepeats } from '../../services/repeat-bills'

const Body = z.object({ personId: zId, year: zYear, issuer: z.string().min(1).max(200), documentIds: zIds }).strict()

/** Pressed by the person, so the claims count at once. Answers with the claims it made, to send back to undo them. */
export default defineEventHandler(async event => claimRepeats(getDb(), await bodyOf(event, Body)))
