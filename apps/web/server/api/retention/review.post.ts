import { z } from 'zod'
import { getDb } from '../../../db/client'
import { todayInMalaysia } from '../../services/common'
import { answerReview } from '../../services/retention'

const Body = z.object({ answer: z.enum(['keep', 'binned']) })

export default defineEventHandler(async (event) => {
  await answerReview(getDb(), (await bodyOf(event, Body)).answer, todayInMalaysia())
  return { ok: true }
})
