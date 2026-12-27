import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { updatePerson } from '../../../services/people'

const Body = z.object({ name: zName, birthDate: zDate.nullable(), gender: z.enum(['female', 'male']).nullable(), marriedSince: zMarriedSince.nullable() }).partial()
  .refine(b => Object.keys(b).length > 0)

export default defineEventHandler(async (event) => {
  await updatePerson(getDb(), idOf(event), await bodyOf(event, Body))
  return { ok: true }
})
