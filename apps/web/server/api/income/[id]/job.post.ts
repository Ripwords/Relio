import { getDb } from '../../../../db/client'
import { sideToJob } from '../../../services/income'

/** Side work that is paid through a payroll becomes a job, keeping its payments. */
export default defineEventHandler(async (event) => {
  await sideToJob(getDb(), idOf(event))
  return { ok: true }
})
