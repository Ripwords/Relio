import { z } from 'zod'
import { getDb } from '../../db/client'
import { todayInMalaysia } from '../services/common'
import { taxByYear } from '../services/year'

/** Asked for by the Year page only, after it has loaded: it works out several years. */
export default defineEventHandler(event => taxByYear(getDb(), queryOf(event, z.object({ person: zId })).person, todayInMalaysia()))
