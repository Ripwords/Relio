import { z } from 'zod'
import { claimChoices } from '../services/year'

export default defineEventHandler(event => claimChoices(queryOf(event, z.object({ year: zYear })).year))
