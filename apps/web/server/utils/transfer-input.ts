import { z } from 'zod'

/** What the person says money received is. Side work with no income chosen is added under `name`. */
export const zTransferChoice = z.object({
  what: z.enum(['side', 'job', 'none']), sourceId: zId.nullable().optional(), name: zName.nullable().optional(), isRegular: zAnswer.optional(), isBusiness: zAnswer.optional(),
}).strict()
