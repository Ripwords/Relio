import type { H3Event } from 'h3'
import { z } from 'zod'

export const zSen = z.number().int().nonnegative().max(1_000_000_000_000)
export const zDate = z.string().date()
export const zId = z.string().uuid()
export const zYear = z.coerce.number().int().min(2000).max(2100)
export const zName = z.string().trim().min(1).max(120)
export const zNote = z.string().trim().max(500).nullable()
export const zAnswer = z.boolean().nullable()

export const zPersonYearQuery = z.object({ person: zId, year: zYear })

/** Reports which fields are wrong, without echoing what was typed. */
function parsed<T extends z.ZodTypeAny>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const fields = [...new Set(result.error.issues.map(i => i.path.join('.')).filter(Boolean))]
  throw createError({ statusCode: 400, statusMessage: 'Some details are missing or not valid.', data: { fields } })
}

export const bodyOf = async <T extends z.ZodTypeAny>(event: H3Event, schema: T): Promise<z.output<T>> => parsed(schema, await readBody(event))
export const queryOf = <T extends z.ZodTypeAny>(event: H3Event, schema: T): z.output<T> => parsed(schema, getQuery(event))
export const idOf = (event: H3Event): string => parsed(zId, getRouterParam(event, 'id'))
export const yearParam = (event: H3Event): number => parsed(zYear, getRouterParam(event, 'year'))
