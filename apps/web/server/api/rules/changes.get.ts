import { z } from 'zod'
import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { ruleChanges } from '../../services/rule-updates'

export default defineEventHandler(event => ruleChanges(getDb(), queryOf(event, z.object({ year: zYear })).year, todayInMalaysia()))
