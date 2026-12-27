import { z } from 'zod'
import { getTaxpayer } from '../../services/people'
import { getDb } from '../../../db/client'
import type { KeepFoundInput } from '../../services/job-kinds'
import { MOST_FOUND } from '../../services/mail-search'

const Ref = z.object({ mailboxId: zId, folder: z.string().min(1).max(1000), uid: z.number().int().positive(), uidValidity: z.string().min(1).max(40) })
const Body = z.object({ person: zId, refs: z.array(Ref).min(1).max(MOST_FOUND), pay: z.boolean() })

/** Starts keeping the emails a search found and answers at once. */
export default defineEventHandler(async (event) => {
  const input: KeepFoundInput = await bodyOf(event, Body)
  await getTaxpayer(getDb(), input.person)
  return jobs().add('keep-found', input.person, input, { total: input.refs.length })
})
