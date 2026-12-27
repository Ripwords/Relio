import { z } from 'zod'
import { getDb } from '../../../db/client'
import { removedSources } from '../../services/income'

/** What a person removed from their income and can still put back. */
export default defineEventHandler(event => removedSources(getDb(), queryOf(event, z.object({ person: zId })).person))
