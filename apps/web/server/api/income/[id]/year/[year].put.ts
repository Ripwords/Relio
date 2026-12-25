import { z } from 'zod'
import { getDb } from '../../../../../db/client'
import { setSourceYear } from '../../../../services/income'

const figure = zSen.nullable()
const Body = z.object({ totalSen: figure, pcbSen: figure, epfSen: figure, socsoSen: figure }).partial()
  .refine(b => Object.keys(b).length > 0)

export default defineEventHandler(async (event) => {
  await setSourceYear(getDb(), idOf(event), yearParam(event), await bodyOf(event, Body))
  return { ok: true }
})
