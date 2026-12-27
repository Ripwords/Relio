import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { typePay } from '../../../services/read-outcome'

const Body = z.object({
  period: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/), grossSen: zSen,
  basicSen: zSen.nullable(), pcbSen: zSen.nullable(), epfSen: zSen.nullable(), socsoSen: zSen.nullable(),
})

/** Keeps the pay figures a person typed for a document that could not be read. */
export default defineEventHandler(async (event) => {
  await typePay(getDb(), idOf(event), await bodyOf(event, Body))
  return { ok: true }
})
