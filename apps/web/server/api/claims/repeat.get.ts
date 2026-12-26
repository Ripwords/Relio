import { getDb } from '../../../db/client'
import { repeatHabits } from '../../services/repeat-bills'

/** The issuers whose bills this person has always claimed under one relief, for offering the same for the ones still waiting. */
export default defineEventHandler((event) => {
  const { person, year } = queryOf(event, zPersonYearQuery)
  return repeatHabits(getDb(), person, year)
})
