import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { savingsFor } from '../../services/year-savings'

/** Lawful ways to lower one year's tax, each figure from the tax engine. No AI service is used and nothing is changed. */
export default defineEventHandler(async (event) => {
  const { person, year } = queryOf(event, zPersonYearQuery)
  return savingsFor(getDb(), person, year, todayInMalaysia())
})
