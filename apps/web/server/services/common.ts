import { createError } from 'h3'
import type { Db } from '../../db/client'

export type Tx = Db | Parameters<Parameters<Db['transaction']>[0]>[0]

/** A problem the person using the app can act on. The message is shown as written. */
export const refuse = (message: string, statusCode = 422) => createError({ statusCode, statusMessage: message, message })

export function found<T>(row: T | undefined, what: string): T {
  if (row === undefined) throw refuse(`That ${what} no longer exists.`, 404)
  return row
}

export function todayInMalaysia(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(now)
}

export const yearOf = (date: string): number => Number(date.slice(0, 4))

/** The same value always gives the same text, whatever order the database returned its keys in. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v)
}
