import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { jobToSide } from '../../../services/income'

/** Undo of turning side work into a job. */
export default defineEventHandler(async (event) => {
  const { startDate } = await bodyOf(event, z.object({ startDate: zDate }))
  await jobToSide(getDb(), idOf(event), startDate)
  return { ok: true }
})
