import { z } from 'zod'
import { getDb } from '../../../db/client'
import { rulesList } from '../../services/rule-edits'

export default defineEventHandler(event => rulesList(getDb(), queryOf(event, z.object({ year: zYear })).year))
