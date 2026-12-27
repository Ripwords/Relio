import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { checkYear } from '../../services/year-checks'

/** What is worth fixing or looking at in one year, worked out from the records alone. No AI service is used and nothing is changed. */
export default defineEventHandler(async (event) => {
  const { person, year } = queryOf(event, zPersonYearQuery)
  const db = getDb()
  const findings = await checkYear(db, person, year, { today: todayInMalaysia(), backup: await backupNow(db) })
  return { year, findings: findings.map(({ kind, severity, title, detail, action }) => ({ kind, severity, title, detail, action })) }
})
