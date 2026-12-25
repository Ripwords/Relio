import { Readable } from 'node:stream'
import { getDb } from '../../db/client'
import { todayInMalaysia } from '../services/common'
import { exportYear } from '../services/export'

export default defineEventHandler(async (event) => {
  const { person, year } = queryOf(event, zPersonYearQuery)
  const parts = exportYear(getDb(), vault(), person, year, todayInMalaysia())
  // Every check runs before the first part, so a problem is still an ordinary error here.
  const first = await parts.next()
  async function* all() {
    if (!first.done) yield first.value
    yield* parts
  }
  setHeader(event, 'Content-Type', 'application/zip')
  setHeader(event, 'Content-Disposition', `attachment; filename="relio-${year}.zip"`)
  return sendStream(event, Readable.from(all()))
})
