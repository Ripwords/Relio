import { getDb } from '../../../db/client'
import { listTransfers } from '../../services/transfers'

export default defineEventHandler((event) => {
  const { person, year } = queryOf(event, zPersonYearQuery)
  return listTransfers(getDb(), person, year)
})
