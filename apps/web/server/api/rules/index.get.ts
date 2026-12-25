import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { ruleUpdates } from '../../services/rule-updates'

export default defineEventHandler(() => ruleUpdates(getDb(), todayInMalaysia()))
