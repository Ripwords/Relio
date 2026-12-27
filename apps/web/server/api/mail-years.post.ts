import { z } from 'zod'
import { getDb } from '../../db/client'
import { todayInMalaysia } from '../services/common'
import { lookThroughYear } from '../services/mailboxes'

const Body = z.object({ year: zYear })

export default defineEventHandler(async (event) => {
  const { year } = await bodyOf(event, Body)
  const started = await lookThroughYear(getDb(), year, todayInMalaysia())
  checkMailsSoon(started)
  return { started: started.length }
})
