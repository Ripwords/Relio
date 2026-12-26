import { z } from 'zod'
import { getDb } from '../../db/client'
import { claimChoices } from '../services/year'

export default defineEventHandler(event => claimChoices(getDb(), queryOf(event, z.object({ year: zYear })).year))
