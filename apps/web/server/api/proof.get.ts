import { getDb } from '../../db/client'
import { proofIn } from '../services/proof'
import { encryptionKey } from '../utils/secrets'

/** The documents behind each payment, cost and claim of a year, and the ones that may be: by the figure's ID. */
export default defineEventHandler((event) => {
  const { person, year } = queryOf(event, zPersonYearQuery)
  return proofIn(getDb(), encryptionKey(), person, year)
})
