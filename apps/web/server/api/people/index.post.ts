import { z } from 'zod'
import { getDb } from '../../../db/client'
import { addChild, addTaxpayer } from '../../services/people'
import { settleEveryone } from '../../services/statements'

const Body = z.discriminatedUnion('role', [
  z.object({
    role: z.literal('taxpayer'), name: zName, birthDate: zDate.nullable(),
    gender: z.enum(['female', 'male']).nullable(), spouseOf: zId.optional(), marriedSince: zMarriedSince.optional(),
  }),
  z.object({ role: z.literal('child'), name: zName, birthDate: zDate, claimedBy: zId }),
])

export default defineEventHandler(async (event) => {
  const body = await bodyOf(event, Body)
  const { id } = body.role === 'child' ? await addChild(getDb(), body) : await addTaxpayer(getDb(), {
    name: body.name, birthDate: body.birthDate, gender: body.gender, spouseOf: body.spouseOf, marriedSince: body.marriedSince,
  })
  // A child decides whether education insurance counts, so the statements are settled again.
  if (body.role === 'child') await settleEveryone(getDb())
  return { id }
})
