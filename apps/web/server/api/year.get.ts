import { getDb } from '../../db/client'
import { todayInMalaysia } from '../services/common'
import { yearView } from '../services/year'

export default defineEventHandler(async (event) => {
  const { person, year } = queryOf(event, zPersonYearQuery)
  return yearView(getDb(), person, year, todayInMalaysia())
})
